import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

export type Stage = 'dev' | 'prod';

interface SiteStackProps extends cdk.StackProps {
  stage: Stage;
}

const repoRoot = path.join(import.meta.dirname, '..', '..');

/**
 * Square location IDs used for the *initial* admin settings, in display order (Coppell, Lake Worth),
 * only until the settings are first saved in the admin page.
 * dev = the Square sandbox locations made by `npm run seed:sandbox`;
 * prod = "Apartment Pickup" (Coppell) and "Lake Worth Pickup" in the real account (`npm run square:check -- prod`).
 * The Fort Worth location isn't a pickup spot and stays off the site.
 */
const PICKUP_LOCATION_IDS: Record<Stage, string[]> = {
  dev: ['LSJQDXXVFFCAT', 'L8MPS7YN6GQKW'],
  prod: ['LXZQC47E8AZDK', 'LZYKSSF5PDE18'],
};

/**
 * Only items published to this Square sales channel appear on the site. In prod it's the
 * "Cocoa Sugar Bakery" (Square Online) channel: the same 8 items the current Square Online shop shows.
 * The sandbox items have no channels, so dev shows everything.
 */
const ONLINE_CHANNEL_ID: Record<Stage, string> = {
  dev: '',
  prod: 'CH_u54z6zYl96rXSZNcwGNcFXk7RpcsQ3dSsAQmhVR29945o',
};

/**
 * Site addresses Square may send customers back to after paying (the first is the default).
 * Listed here rather than read from the distribution, which would make the stack depend on itself.
 * prod: the CloudFront address for now; the real domain goes first in Phase 7.
 */
const SITE_URLS: Record<Stage, string[]> = {
  dev: ['https://d3vrlm7pa2hdbo.cloudfront.net', 'http://localhost:5173'],
  prod: ['https://cocoasugarbakery.com', 'https://www.cocoasugarbakery.com', 'https://d3a0z7dte6ycwh.cloudfront.net'],
};

/**
 * The site's own domain. DNS is at Cloudflare (records set to "DNS only"), so the certificate is made
 * outside the stack: requested with `aws acm request-certificate` in us-east-1, validated by the
 * CNAME records ACM gave, then its ARN is listed here. www sends visitors to the bare domain.
 */
/**
 * Whether the API requires the secret header CloudFront adds (see the Function URL origin below).
 * Roll out in two deploys: CloudFront must be sending the header everywhere before the API requires it.
 */
const ORIGIN_CHECK: Record<Stage, 'on' | 'off'> = {
  dev: 'on',
  prod: 'on',
};

const SITE_DOMAIN: Record<Stage, { names: string[]; certificateArn: string } | undefined> = {
  dev: undefined,
  prod: {
    names: ['cocoasugarbakery.com', 'www.cocoasugarbakery.com'],
    certificateArn: 'arn:aws:acm:us-east-1:142457533458:certificate/43dafd2a-759f-48ed-b47a-4d8316927c52',
  },
};

/**
 * The whole site:
 *   CloudFront ─┬─ /api/*  → Lambda (Hono API) via its Function URL
 *               └─ others  → S3 (built React app); page routes are rewritten to /index.html
 */
export class SiteStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: SiteStackProps) {
    super(scope, id, props);
    const { stage } = props;
    const isProd = stage === 'prod';

    // ── Frontend files ────────────────────────────────────────────────
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // The bucket only holds build output, so dev can be torn down completely.
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProd,
    });

    // ── Data: admin settings and login-attempt counters ───────────────
    // On-demand with low caps: a few cents at most, even under abuse.
    const table = new dynamodb.TableV2(this, 'DataTable', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand({ maxReadRequestUnits: 50, maxWriteRequestUnits: 20 }),
      timeToLiveAttribute: 'expiresAt',
      deletionProtection: isProd,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: isProd },
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    // ── API ───────────────────────────────────────────────────────────
    const apiFunction = new nodejs.NodejsFunction(this, 'ApiFunction', {
      entry: path.join(repoRoot, 'api', 'src', 'lambda.ts'),
      handler: 'handler',
      projectRoot: repoRoot,
      depsLockFilePath: path.join(repoRoot, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: cdk.Duration.seconds(15),
      environment: {
        STAGE: stage,
        PICKUP_LOCATION_IDS: PICKUP_LOCATION_IDS[stage].join(','),
        TABLE_NAME: table.tableName,
        SITE_URLS: SITE_URLS[stage].join(','),
        ONLINE_CHANNEL_ID: ONLINE_CHANNEL_ID[stage],
        ORIGIN_CHECK: ORIGIN_CHECK[stage],
        NODE_OPTIONS: '--enable-source-maps',
      },
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: 'node24',
        minify: true,
        sourceMap: true,
        mainFields: ['module', 'main'],
        // Lets bundled CommonJS dependencies call require() inside an ES module.
        banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      logGroup: new logs.LogGroup(this, 'ApiLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });

    // Secrets are stored with `npm run secret:set` (never in code); the API reads them at runtime.
    for (const [id, name] of [
      ['SquareTokenParam', 'square-access-token'],
      ['AdminHashParam', 'admin-password-hash'],
      ['SessionSecretParam', 'session-secret'],
    ]) {
      ssm.StringParameter.fromSecureStringParameterAttributes(this, id, {
        parameterName: `/cocoa-sugar-bakery/${stage}/${name}`,
      }).grantRead(apiFunction);
    }
    // A random value stored outside the code (a plain String parameter, since CloudFront needs it
    // at deploy time). Made once per stage with `aws ssm put-parameter`; see PLAN.md.
    const originSecretName = `/cocoa-sugar-bakery/${stage}/origin-verify`;
    ssm.StringParameter.fromStringParameterName(this, 'OriginSecretParam', originSecretName).grantRead(apiFunction);
    table.grantReadWriteData(apiFunction);

    // Public URL; CloudFront sits in front of it and adds a secret header the API requires
    // (ORIGIN_CHECK), so calling this URL directly gets 403.
    const apiUrl = apiFunction.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });

    // ── CloudFront ────────────────────────────────────────────────────
    // Single-page app: any path without a file extension (e.g. /shop, /product/x) serves index.html.
    // www.<domain> gets a permanent redirect to the bare domain, keeping the path and query.
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value : '';
  if (host.indexOf('www.') === 0) {
    var qs = Object.keys(request.querystring).map(function (k) {
      var q = request.querystring[k];
      return q.multiValue ? q.multiValue.map(function (m) { return k + '=' + m.value; }).join('&') : k + '=' + q.value;
    }).join('&');
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://' + host.slice(4) + request.uri + (qs ? '?' + qs : '') } },
    };
  }
  var lastSegment = request.uri.split('/').pop();
  if (lastSegment.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}`),
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `Cocoa Sugar Bakery (${stage})`,
      ...(SITE_DOMAIN[stage] && {
        domainNames: SITE_DOMAIN[stage].names,
        certificate: acm.Certificate.fromCertificateArn(this, 'SiteCertificate', SITE_DOMAIN[stage].certificateArn),
      }),
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [
          { function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          // The secret header proves a request came through CloudFront (the API checks it).
          origin: new origins.FunctionUrlOrigin(apiUrl, {
            customHeaders: { 'x-origin-verify': ssm.StringParameter.valueForStringParameter(this, originSecretName) },
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          // The API sets its own Cache-Control where caching is safe (e.g. the catalog).
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          // Only the headers the API uses. CloudFront-Viewer-Address is the visitor's real IP (used to
          // rate-limit admin logins); CloudFront-* headers are only sent when listed. Never forward Host:
          // a Function URL rejects it.
          originRequestPolicy: new cloudfront.OriginRequestPolicy(this, 'ApiOriginRequestPolicy', {
            comment: `Cocoa Sugar ${stage} API`,
            headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
              'Accept',
              'Content-Type',
              'Origin',
              'CloudFront-Viewer-Address',
            ),
            queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
            cookieBehavior: cloudfront.OriginRequestCookieBehavior.all(),
          }),
        },
      },
    });

    // ── Upload the built React app (web/dist) ─────────────────────────
    const webDist = path.join(repoRoot, 'web', 'dist');

    // Hashed JS/CSS/images: cache for a year.
    new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [s3deploy.Source.asset(webDist, { exclude: ['index.html'] })],
      destinationBucket: siteBucket,
      cacheControl: [
        s3deploy.CacheControl.maxAge(cdk.Duration.days(365)),
        s3deploy.CacheControl.immutable(),
      ],
      prune: false,
    });

    // index.html: always re-check, so new deploys show up right away.
    new s3deploy.BucketDeployment(this, 'DeployIndex', {
      sources: [s3deploy.Source.asset(webDist, { exclude: ['*', '!index.html'] })],
      destinationBucket: siteBucket,
      cacheControl: [s3deploy.CacheControl.noCache()],
      prune: false,
      distribution,
      distributionPaths: ['/index.html'],
    });

    new cdk.CfnOutput(this, 'SiteUrl', { value: `https://${distribution.distributionDomainName}` });
    if (SITE_DOMAIN[stage]) {
      // In Cloudflare: a CNAME for each domain name pointing here, set to "DNS only".
      new cdk.CfnOutput(this, 'DnsTarget', { value: distribution.distributionDomainName });
    }
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
    new cdk.CfnOutput(this, 'ApiFunctionName', { value: apiFunction.functionName });
  }
}
