import { SquareClient, SquareEnvironment } from 'square';
import { stage } from './config.ts';
import { getSecret } from './secrets.ts';

let client: Promise<SquareClient> | undefined;

/** Square client: the sandbox for dev, the real store for prod. */
export function getSquare(): Promise<SquareClient> {
  client ??= getSecret('square-access-token').then(
    (token) =>
      new SquareClient({
        token,
        environment: stage === 'prod' ? SquareEnvironment.Production : SquareEnvironment.Sandbox,
      }),
  );
  client.catch(() => (client = undefined));
  return client;
}
