#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { SiteStack, type Stage } from '../lib/site-stack.ts';

const app = new cdk.App();

const stage = app.node.tryGetContext('stage') as string | undefined;
if (stage !== 'dev' && stage !== 'prod') {
  throw new Error('Pass the stage: -c stage=dev or -c stage=prod');
}

// Every resource gets these tags. Turn on "project" as a cost allocation tag in AWS Billing
// to see this site's costs on their own.
cdk.Tags.of(app).add('project', 'cocoa-sugar-bakery');
cdk.Tags.of(app).add('stage', stage);

new SiteStack(app, `CocoaSugarBakery-${stage}`, {
  stage: stage as Stage,
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  description: `Cocoa Sugar Bakery website (${stage})`,
});
