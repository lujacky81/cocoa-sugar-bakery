/**
 * Fill the Square SANDBOX with test data that mirrors the real shop, so the site can be built
 * without touching the real store.
 *
 *   npm run seed:sandbox
 *
 * - Only ever talks to Square's sandbox. A production token doesn't work there, so it can't touch the real store.
 * - Safe to re-run: locations and items that already exist (matched by name) are skipped.
 * - Reads the token from SSM (/cocoa-sugar-bakery/dev/square-access-token) and never prints it.
 *
 * Test differences, on purpose, so availability rules can be checked:
 * - "S'mores Cookie" is not sold at Lake Worth.
 * - "Key Lime Pie Cookie" 12pc tracks stock: 20 at Coppell, 0 at Lake Worth (so it shows as sold out there).
 *   Square sets "sold out" from stock counts; its sold_out flag can't be set through the API.
 */
import { randomUUID } from 'node:crypto';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { fromIni } from '@aws-sdk/credential-providers';
import { SquareClient, SquareEnvironment, type Square } from 'square';

const ssm = new SSMClient({ region: 'us-east-1', credentials: fromIni({ profile: 'cocoa' }) });
const param = await ssm.send(
  new GetParameterCommand({ Name: '/cocoa-sugar-bakery/dev/square-access-token', WithDecryption: true }),
);
const token = param.Parameter?.Value;
if (!token) throw new Error('Sandbox token not found in SSM. Run: npm run secret:set -- dev square-access-token');

const square = new SquareClient({ token, environment: SquareEnvironment.Sandbox });

// ── Locations ─────────────────────────────────────────────────────────
const LOCATIONS = [
  {
    key: 'coppell',
    name: 'Cocoa Sugar Bakery - Coppell',
    address: { addressLine1: '3333 Bleecker St', locality: 'Coppell', administrativeDistrictLevel1: 'TX', postalCode: '75019', country: 'US' },
  },
  {
    key: 'lakeWorth',
    name: 'Cocoa Sugar Bakery - Lake Worth',
    address: { addressLine1: '3980 Boat Club Rd', addressLine2: 'Ste 207', locality: 'Lake Worth', administrativeDistrictLevel1: 'TX', postalCode: '76135', country: 'US' },
  },
] as const;

const existingLocations = (await square.locations.list()).locations ?? [];
const locationIds: Record<string, string> = {};
for (const loc of LOCATIONS) {
  const found = existingLocations.find((l) => l.name === loc.name);
  if (found?.id) {
    locationIds[loc.key] = found.id;
    console.log(`Location exists: ${loc.name}`);
    continue;
  }
  const created = await square.locations.create({
    location: {
      name: loc.name,
      address: loc.address as Square.Address,
      timezone: 'America/Chicago',
      phoneNumber: '469-844-8113',
      description: 'Pickup location (sandbox test data)',
    },
  });
  locationIds[loc.key] = created.location!.id!;
  console.log(`Location created: ${loc.name}`);
}

// ── Catalog ───────────────────────────────────────────────────────────
const existingNames = new Set<string>();
for await (const obj of await square.catalog.list({ types: 'ITEM,CATEGORY,MODIFIER_LIST' })) {
  if (obj.type === 'ITEM') existingNames.add(`ITEM:${obj.itemData?.name}`);
  if (obj.type === 'CATEGORY') existingNames.add(`CATEGORY:${obj.categoryData?.name}`);
  if (obj.type === 'MODIFIER_LIST') existingNames.add(`MODIFIER_LIST:${obj.modifierListData?.name}`);
}

const money = (dollars: number): Square.Money => ({ amount: BigInt(Math.round(dollars * 100)), currency: 'USD' });
const objects: Square.CatalogObject[] = [];

const CATEGORIES = ['Cookies', 'Brownies', 'Specialties'];
for (const name of CATEGORIES) {
  if (existingNames.has(`CATEGORY:${name}`)) continue;
  objects.push({ type: 'CATEGORY', id: `#cat-${name}`, presentAtAllLocations: true, categoryData: { name } });
}

if (!existingNames.has('MODIFIER_LIST:Nuts')) {
  objects.push({
    type: 'MODIFIER_LIST',
    id: '#mods-nuts',
    presentAtAllLocations: true,
    modifierListData: {
      name: 'Nuts',
      selectionType: 'MULTIPLE',
      modifiers: [
        { type: 'MODIFIER', id: '#mod-walnut', presentAtAllLocations: true, modifierData: { name: 'Walnut', priceMoney: money(1.5) } },
        { type: 'MODIFIER', id: '#mod-pecan', presentAtAllLocations: true, modifierData: { name: 'Pecan', priceMoney: money(1.5) } },
      ],
    },
  });
}

interface SeedItem {
  name: string;
  description: string;
  categories: string[];
  prices: [number, number]; // 6pc, 12pc
  nuts?: boolean;
  absentAt?: string[];
  /** 12pc tracks stock with these counts per location key. */
  stockTest12?: Record<string, number>;
}

const ITEMS: SeedItem[] = [
  { name: 'Chocolate Chip Cookie', description: 'Rich, gooey chocolate with a hint of vanilla. Crispy outside, soft and chewy inside.', categories: ['Cookies'], prices: [30, 55], nuts: true },
  { name: 'Da Birthday Cookie', description: 'A celebration in every bite, loaded with sprinkles.', categories: ['Cookies'], prices: [30, 55] },
  { name: 'Snickerdoodles', description: 'Classic cinnamon-sugar snickerdoodles.', categories: ['Cookies'], prices: [30, 55] },
  { name: 'Key Lime Pie Cookie', description: 'Tangy key lime with a graham cracker crunch.', categories: ['Cookies', 'Specialties'], prices: [45, 80], stockTest12: { coppell: 20, lakeWorth: 0 } },
  { name: 'Banana Pudding Cookie', description: 'Banana pudding, reimagined as a cookie.', categories: ['Cookies', 'Specialties'], prices: [45, 80] },
  { name: "S'mores Cookie", description: 'Toasted marshmallow, chocolate and graham.', categories: ['Cookies', 'Specialties'], prices: [45, 80], absentAt: ['lakeWorth'] },
  { name: 'Espresso Brownies', description: 'Fudgy brownies with a kick of espresso.', categories: ['Brownies'], prices: [35, 65], nuts: true },
  { name: 'Tiramisu Brownie', description: 'Brownie meets tiramisu: coffee, cocoa and mascarpone.', categories: ['Brownies', 'Specialties'], prices: [45, 80] },
];

const categoryRef = (name: string) => ({ id: `#cat-${name}` });

for (const [i, item] of ITEMS.entries()) {
  if (existingNames.has(`ITEM:${item.name}`)) {
    console.log(`Item exists: ${item.name}`);
    continue;
  }
  const absentAtLocationIds = (item.absentAt ?? []).map((k) => locationIds[k]);
  const presence = absentAtLocationIds.length
    ? { presentAtAllLocations: true, absentAtLocationIds }
    : { presentAtAllLocations: true };

  const variation = (size: '6pc' | '12pc', price: number, ordinal: number): Square.CatalogObject => ({
    type: 'ITEM_VARIATION',
    id: `#var-${i}-${size}`,
    ...presence,
    itemVariationData: {
      itemId: `#item-${i}`,
      name: size,
      ordinal,
      pricingType: 'FIXED_PRICING',
      priceMoney: money(price),
      trackInventory: size === '12pc' && Boolean(item.stockTest12) ? true : undefined,
    },
  });

  objects.push({
    type: 'ITEM',
    id: `#item-${i}`,
    ...presence,
    itemData: {
      name: item.name,
      description: item.description,
      categories: item.categories.map(categoryRef),
      productType: 'REGULAR',
      variations: [variation('6pc', item.prices[0], 0), variation('12pc', item.prices[1], 1)],
      modifierListInfo: item.nuts
        ? [{ modifierListId: '#mods-nuts', minSelectedModifiers: 0, maxSelectedModifiers: 2, enabled: true }]
        : undefined,
    },
  });
}

// Categories/modifier lists that already exist must be referenced by their real IDs.
if (objects.length) {
  const realIds = new Map<string, string>();
  for await (const obj of await square.catalog.list({ types: 'CATEGORY,MODIFIER_LIST' })) {
    if (obj.type === 'CATEGORY' && obj.id) realIds.set(`#cat-${obj.categoryData?.name}`, obj.id);
    if (obj.type === 'MODIFIER_LIST' && obj.id && obj.modifierListData?.name === 'Nuts') realIds.set('#mods-nuts', obj.id);
  }
  const newIds = new Set(objects.map((o) => o.id));
  const resolve = (id: string) => (newIds.has(id) ? id : (realIds.get(id) ?? id));
  for (const obj of objects) {
    if (obj.type !== 'ITEM' || !obj.itemData) continue;
    obj.itemData.categories = obj.itemData.categories?.map((c) => ({ id: resolve(c.id!) }));
    obj.itemData.modifierListInfo = obj.itemData.modifierListInfo?.map((m) => ({ ...m, modifierListId: resolve(m.modifierListId) }));
  }

  const result = await square.catalog.batchUpsert({ idempotencyKey: randomUUID(), batches: [{ objects }] });
  const count = (type: string) => result.objects?.filter((o) => o.type === type).length ?? 0;
  console.log(`Created ${count('ITEM')} items, ${count('CATEGORY')} categories, ${count('MODIFIER_LIST')} modifier lists.`);
} else {
  console.log('Nothing new to create.');
}

// ── Test stock (runs every time; safe to repeat) ────────────────────
for (const item of ITEMS.filter((i) => i.stockTest12)) {
  let variation: Square.CatalogObject | undefined;
  for await (const obj of await square.catalog.list({ types: 'ITEM' })) {
    if (obj.type === 'ITEM' && obj.itemData?.name === item.name) {
      variation = obj.itemData.variations?.find((v) => v.type === 'ITEM_VARIATION' && v.itemVariationData?.name === '12pc');
    }
  }
  if (variation?.type !== 'ITEM_VARIATION' || !variation.id || !variation.itemVariationData) continue;
  if (!variation.itemVariationData.trackInventory) {
    variation.itemVariationData.trackInventory = true;
    await square.catalog.batchUpsert({ idempotencyKey: randomUUID(), batches: [{ objects: [variation] }] });
  }
  const occurredAt = new Date().toISOString();
  await square.inventory.batchCreateChanges({
    idempotencyKey: randomUUID(),
    ignoreUnchangedCounts: true,
    changes: Object.entries(item.stockTest12!).map(([key, quantity]) => ({
      type: 'PHYSICAL_COUNT',
      physicalCount: {
        catalogObjectId: variation!.id,
        locationId: locationIds[key],
        state: 'IN_STOCK',
        quantity: String(quantity),
        occurredAt,
      },
    })),
  });
  console.log(`Stock set for ${item.name} 12pc:`, item.stockTest12);
}

console.log('Sandbox locations:', locationIds);
