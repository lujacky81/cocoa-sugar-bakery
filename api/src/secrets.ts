import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { stage } from './config.ts';

// Secrets live in SSM Parameter Store as /cocoa-sugar-bakery/<stage>/<name> (see infra/scripts/set-secret.ts).
// Cached for the life of the Lambda container, so SSM is called once per cold start.
const cache = new Map<string, Promise<string>>();
let client: SSMClient | undefined;

export type SecretName = 'square-access-token';

export function getSecret(name: SecretName): Promise<string> {
  const key = `/cocoa-sugar-bakery/${stage}/${name}`;
  let value = cache.get(key);
  if (!value) {
    client ??= new SSMClient({ region: 'us-east-1' });
    value = client
      .send(new GetParameterCommand({ Name: key, WithDecryption: true }))
      .then((res) => {
        const v = res.Parameter?.Value;
        if (!v) throw new Error(`Secret ${key} is empty`);
        return v;
      });
    value.catch(() => cache.delete(key)); // retry on the next request after a failure
    cache.set(key, value);
  }
  return value;
}
