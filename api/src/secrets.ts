import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { stage } from './config.ts';

// Secrets live in SSM Parameter Store as /cocoa-sugar-bakery/<stage>/<name> (see infra/scripts/set-secret.ts).
// Cached for 5 minutes per Lambda container, so a changed password or token is picked up soon after.
const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: Promise<string> }>();
let client: SSMClient | undefined;

// origin-verify is a plain String parameter (CloudFront reads it at deploy time); the others are SecureStrings.
export type SecretName = 'square-access-token' | 'admin-password-hash' | 'session-secret' | 'origin-verify';

export function getSecret(name: SecretName): Promise<string> {
  const key = `/cocoa-sugar-bakery/${stage}/${name}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  client ??= new SSMClient({ region: 'us-east-1' });
  const value = client
    .send(new GetParameterCommand({ Name: key, WithDecryption: true }))
    .then((res) => {
      const v = res.Parameter?.Value;
      if (!v) throw new Error(`Secret ${key} is empty`);
      return v;
    });
  value.catch(() => cache.delete(key)); // retry on the next request after a failure
  cache.set(key, { at: Date.now(), value });
  return value;
}
