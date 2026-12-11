// Runtime configuration. STAGE is set by the CDK stack; locally it defaults to "dev".
export type Stage = 'dev' | 'prod';

export const stage: Stage = process.env.STAGE === 'prod' ? 'prod' : 'dev';

/**
 * Square location IDs used for the default admin settings, until the settings are first saved
 * (then the admin page decides which locations offer pickup).
 */
export const initialPickupLocationIds: string[] = (process.env.PICKUP_LOCATION_IDS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Optional: only list items published to this Square Online channel (CatalogItem.channels).
 * Unset means every non-archived item is listed. Decided against the real catalog in Phase 6.
 */
export const onlineChannelId: string | undefined = process.env.ONLINE_CHANNEL_ID || undefined;

/**
 * Site addresses Square may send customers back to after paying (the first is the default).
 * Set per stage by the CDK stack; a checkout request's Origin is used only if it's in this list.
 */
export const siteUrls: string[] = (process.env.SITE_URLS ?? 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

/**
 * When on, every request must carry the secret header CloudFront adds (ORIGIN_HEADER), so the
 * Lambda's own Function URL can't be called directly. Set by the CDK stack; off when run locally.
 */
export const requireOriginHeader: boolean = process.env.ORIGIN_CHECK === 'on';
export const ORIGIN_HEADER = 'x-origin-verify';
