/**
 * Read-only look at a stage's Square account: locations, sales channels and how the catalog
 * comes out on the website. Changes nothing in Square.
 *
 *   npm run square:check -- <dev|prod>
 *
 * Uses the token stored by `npm run secret:set -- <stage> square-access-token`.
 */
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { fromIni } from '@aws-sdk/credential-providers';
import { SquareClient, SquareEnvironment } from 'square';
import { fetchRawCatalog, normalizeCatalog } from '../../api/src/catalog.ts';

const stage = process.argv[2];
if (stage !== 'dev' && stage !== 'prod') {
  console.error('Usage: npm run square:check -- <dev|prod>');
  process.exit(1);
}

const ssm = new SSMClient({ region: 'us-east-1', credentials: fromIni({ profile: 'cocoa' }) });
const token = (
  await ssm.send(new GetParameterCommand({ Name: `/cocoa-sugar-bakery/${stage}/square-access-token`, WithDecryption: true }))
).Parameter?.Value;
if (!token) throw new Error('No Square token stored for this stage.');
const square = new SquareClient({ token, environment: stage === 'prod' ? SquareEnvironment.Production : SquareEnvironment.Sandbox });

let merchant: { businessName?: string | null } | undefined;
for await (const m of await square.merchants.list()) {
  merchant = m;
  break;
}
console.log(`\nSquare account: ${merchant?.businessName ?? '?'} (${stage === 'prod' ? 'production' : 'sandbox'})`);

const raw = await fetchRawCatalog(square);
console.log('\nLocations:');
for (const l of raw.locations) {
  console.log(`  ${l.id}  ${l.status?.padEnd(8)} ${l.name}  · ${l.address?.locality ?? 'no address'} · ${l.timezone}`);
}

const channelNames = new Map<string, string>();
try {
  for await (const c of await square.channels.list()) channelNames.set(c.id!, `${c.name ?? 'unnamed'} (${c.status})`);
} catch (err) {
  console.log(`\n(Couldn't list sales channels: ${(err as Error).message.split('\n')[0]})`);
}

const items = raw.objects.filter((o) => o.type === 'ITEM') as Extract<(typeof raw.objects)[number], { type: 'ITEM' }>[];
const live = items.filter((o) => !o.itemData?.isArchived);
console.log(`\nCatalog: ${items.length} items (${items.length - live.length} archived), ${raw.objects.filter((o) => o.type === 'CATEGORY').length} categories, ${raw.objects.filter((o) => o.type === 'MODIFIER_LIST').length} modifier lists`);

const perChannel = new Map<string, number>();
for (const i of live) for (const c of i.itemData?.channels ?? []) perChannel.set(c, (perChannel.get(c) ?? 0) + 1);
console.log('\nItems per sales channel (an item can be in several):');
for (const [id, n] of perChannel) console.log(`  ${id}  ${n} items  ${channelNames.get(id) ?? ''}`);
console.log(`  (no channel)  ${live.filter((i) => !i.itemData?.channels?.length).length} items`);
console.log(`Items with a Square Online page (ecomUri): ${live.filter((i) => i.itemData?.ecomUri).length}`);

const variable = live.flatMap((i) =>
  (i.itemData?.variations ?? [])
    .filter((v) => v.type === 'ITEM_VARIATION' && v.itemVariationData?.pricingType === 'VARIABLE_PRICING')
    .map((v) => `${i.itemData?.name} / ${(v as { itemVariationData?: { name?: string } }).itemVariationData?.name}`),
);
if (variable.length) console.log(`\nVariations with no set price (left off the website): ${variable.join('; ')}`);

const active = raw.locations.filter((l) => l.status === 'ACTIVE').map((l) => l.id!);
const catalog = normalizeCatalog(raw, active);
console.log(`\nOn the website, with every active location (before any channel filter): ${catalog.items.length} items`);
for (const loc of catalog.locations) {
  const avail = catalog.items.filter((i) => i.variations.some((v) => v.availableAt.includes(loc.id))).length;
  const sold = catalog.items.filter((i) => i.variations.some((v) => v.soldOutAt.includes(loc.id))).length;
  console.log(`  ${loc.name}: ${avail} items available, ${sold} with a sold-out size`);
}
console.log(`  Without photos: ${catalog.items.filter((i) => !i.imageUrls.length).length}`);
for (const [id] of perChannel) {
  const names = live.filter((i) => !(i.itemData?.channels ?? []).includes(id)).map((i) => i.itemData?.name);
  console.log(`\nIf only channel ${id} is shown, these ${names.length} items are hidden:\n  ${names.join(', ') || '(none)'}`);
}
