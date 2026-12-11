/**
 * Store a secret in AWS SSM Parameter Store (SecureString, free standard tier).
 *
 *   npm run secret:set -- <stage> <name>
 *   e.g. npm run secret:set -- dev square-access-token
 *
 * The value is typed at a hidden prompt: it never appears on screen, in shell history or in chat.
 * Parameters are stored as /cocoa-sugar-bakery/<stage>/<name>, and the API Lambda reads them at runtime.
 */
import * as readline from 'node:readline';
import { Writable } from 'node:stream';
import { SSMClient, PutParameterCommand } from '@aws-sdk/client-ssm';
import { fromIni } from '@aws-sdk/credential-providers';

const ALLOWED_NAMES = ['square-access-token'] as const;
const [stage, name] = process.argv.slice(2);

if ((stage !== 'dev' && stage !== 'prod') || !ALLOWED_NAMES.includes(name as never)) {
  console.error(`Usage: npm run secret:set -- <dev|prod> <${ALLOWED_NAMES.join('|')}>`);
  process.exit(1);
}

function promptHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
    muted = true;
  });
}

const parameterName = `/cocoa-sugar-bakery/${stage}/${name}`;
const value = await promptHidden(`Paste the value for ${parameterName} (hidden), then press Enter: `);
if (!value) {
  console.error('No value entered. Nothing was saved.');
  process.exit(1);
}

const ssm = new SSMClient({ region: 'us-east-1', credentials: fromIni({ profile: 'cocoa' }) });
await ssm.send(
  new PutParameterCommand({
    Name: parameterName,
    Value: value,
    Type: 'SecureString',
    Tier: 'Standard',
    Overwrite: true,
  }),
);
console.log(`Saved ${parameterName} (${value.length} characters).`);
