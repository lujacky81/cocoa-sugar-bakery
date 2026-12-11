// Runtime configuration. STAGE is set by the CDK stack; locally it defaults to "dev".
export type Stage = 'dev' | 'prod';

export const stage: Stage = process.env.STAGE === 'prod' ? 'prod' : 'dev';

/**
 * Square location IDs offered as pickup locations.
 * Temporary: Phase 3 moves this into the admin settings (DynamoDB).
 */
export const pickupLocationIds: string[] = (process.env.PICKUP_LOCATION_IDS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Optional: only list items published to this Square Online channel (CatalogItem.channels).
 * Unset means every non-archived item is listed. Decided against the real catalog in Phase 6.
 */
export const onlineChannelId: string | undefined = process.env.ONLINE_CHANNEL_ID || undefined;
