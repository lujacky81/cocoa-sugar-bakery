// Defaults for local development only (imported first by local.ts). Lambda gets these from the CDK stack.
process.env.AWS_PROFILE ??= 'cocoa';
process.env.AWS_REGION ??= 'us-east-1';
// Square sandbox pickup locations created by `npm run seed:sandbox`.
process.env.PICKUP_LOCATION_IDS ??= 'LSJQDXXVFFCAT,L8MPS7YN6GQKW';
// The dev stack's DynamoDB table (admin settings), from the deploy output "TableName".
process.env.TABLE_NAME ??= 'CocoaSugarBakery-dev-DataTable447BC44E-A5ICKZ75QD04';
