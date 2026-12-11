import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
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
  prod: ['https://d3a0z7dte6ycwh.cloudfront.net'],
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
    table.grantReadWriteData(apiFunction);

    // Public URL; CloudFront sits in front of it. All checks (admin login, Square signatures,
    // pickup rules) happen inside the API. See PLAN.md section 9 for the planned origin header.
    const apiUrl = apiFunction.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });

    // ── CloudFront ────────────────────────────────────────────────────
    // Single-page app: any path without a file extension (e.g. /shop, /product/x) serves index.html.
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  var lastSegment = request.uri.split('/').pop();
  if (lastSegment.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}`),
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `Cocoa Sugar Bakery (${stage})`,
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
          origin: new origins.FunctionUrlOrigin(apiUrl),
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
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
    new cdk.CfnOutput(this, 'ApiFunctionName', { value: apiFunction.functionName });
  }
}
