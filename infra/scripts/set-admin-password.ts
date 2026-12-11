/**
 * Set (or change) the admin password for the /admin page.
 *
 *   npm run admin:password -- <dev|prod>
 *
 * - The password is typed twice at a hidden prompt; it never appears on screen, in history or in chat.
 * - Only a scrypt hash is stored (SSM SecureString /cocoa-sugar-bakery/<stage>/admin-password-hash).
 * - A new random session-signing secret is stored too, which signs out every existing admin session.
 * - The site picks up the change within about 5 minutes.
 */
import { randomBytes } from 'node:crypto';
import * as readline from 'node:readline';
import { Writable } from 'node:stream';
import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { fromIni } from '@aws-sdk/credential-providers';
import { hashPassword } from '../../api/src/password.ts';

const MIN_LENGTH = 15;
const stage = process.argv[2];
if (stage !== 'dev' && stage !== 'prod') {
  console.error('Usage: npm run admin:password -- <dev|prod>');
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
      resolve(answer);
    });
    muted = true;
  });
}

const password = await promptHidden(`New admin password for ${stage} (hidden, at least ${MIN_LENGTH} characters): `);
if (password.length < MIN_LENGTH) {
  console.error(`Too short (${password.length} characters). Nothing was saved.`);
  process.exit(1);
}
if (password !== password.trim()) {
  console.error('The password starts or ends with a space, which is easy to mistype. Nothing was saved.');
  process.exit(1);
}
const again = await promptHidden('Type it again: ');
if (again !== password) {
  console.error("The two entries don't match. Nothing was saved.");
  process.exit(1);
}

console.log('Hashing…');
const hash = await hashPassword(password);
const ssm = new SSMClient({ region: 'us-east-1', credentials: fromIni({ profile: 'cocoa' }) });
const put = (name: string, value: string) =>
  ssm.send(
    new PutParameterCommand({
      Name: `/cocoa-sugar-bakery/${stage}/${name}`,
      Value: value,
      Type: 'SecureString',
      Tier: 'Standard',
      Overwrite: true,
    }),
  );
await put('admin-password-hash', hash);
await put('session-secret', randomBytes(32).toString('base64url'));
console.log(`Admin password saved for ${stage}. Existing admin sessions are signed out; the site uses the new password within about 5 minutes.`);
