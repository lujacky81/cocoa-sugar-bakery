import { handle } from '@hono/aws-lambda'
import { app } from './app.ts'

// Entry point for the Lambda function (invoked through its Function URL, behind CloudFront).
export const handler = handle(app)
