import type { Square, SquareClient } from 'square';
import { onlineChannelId, pickupLocationIds } from './config.ts';

import type { Catalog, Category, Item, Location, Modifier, ModifierList, Variation } from './catalog-types.ts';

export type * from './catalog-types.ts';

/** Raw data pulled from Square, kept separate so normalizeCatalog can be tested without the network. */
export interface RawCatalog {
  objects: Square.CatalogObject[];
  locations: Square.Location[];
  /** Inventory counts for variations that track stock: `${variationId}:${locationId}` → quantity. */
  inventory: Map<string, number>;
}

// ── Helpers ───────────────────────────────────────────────────────────
type Presence = Pick<Square.CatalogObjectBase, 'presentAtAllLocations' | 'presentAtLocationIds' | 'absentAtLocationIds'>;

function isPresentAt(obj: Presence, locationId: string): boolean {
  if (obj.presentAtAllLocations !== false) {
    // presentAtAllLocations defaults to true when not set.
    return !(obj.absentAtLocationIds ?? []).includes(locationId);
  }
  return (obj.presentAtLocationIds ?? []).includes(locationId);
}

const cents = (m?: Square.Money): number => (m?.amount === undefined || m.amount === null ? 0 : Number(m.amount));

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function addressLines(a?: Square.Address): string[] {
  if (!a) return [];
  const cityLine = [a.locality, [a.administrativeDistrictLevel1, a.postalCode].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return [a.addressLine1, a.addressLine2, cityLine].filter((s): s is string => Boolean(s));
}

// ── Normalization (pure) ──────────────────────────────────────────────
export function normalizeCatalog(raw: RawCatalog, pickupIds: string[], channelId?: string): Catalog {
  const byId = new Map(raw.objects.map((o) => [o.id, o]));

  const locations: Location[] = raw.locations
    .filter((l) => l.id && pickupIds.includes(l.id) && l.status !== 'INACTIVE')
    .sort((a, b) => pickupIds.indexOf(a.id!) - pickupIds.indexOf(b.id!))
    .map((l) => ({
      id: l.id!,
      name: l.name ?? 'Pickup location',
      addressLines: addressLines(l.address),
      phone: l.phoneNumber ?? undefined,
    }));
  const locationIds = locations.map((l) => l.id);

  const imageUrl = (id: string): string | undefined => {
    const obj = byId.get(id);
    return obj?.type === 'IMAGE' ? (obj.imageData?.url ?? undefined) : undefined;
  };

  const usedSlugs = new Set<string>();
  const items: Item[] = [];

  for (const obj of raw.objects) {
    if (obj.type !== 'ITEM' || obj.isDeleted) continue;
    const data = obj.itemData;
    if (!data?.name || data.isArchived) continue;
    if (channelId && !(data.channels ?? []).includes(channelId)) continue;

    const soldAt = locationIds.filter((loc) => isPresentAt(obj, loc));

    const variations: Variation[] = [];
    for (const v of data.variations ?? []) {
      if (v.type !== 'ITEM_VARIATION' || v.isDeleted || !v.itemVariationData) continue;
      const vd = v.itemVariationData;
      if (vd.sellable === false) continue;
      const availableAt: string[] = [];
      const soldOutAt: string[] = [];
      for (const loc of soldAt) {
        if (!isPresentAt(v, loc)) continue;
        const override = vd.locationOverrides?.find((o) => o.locationId === loc);
        const tracked = override?.trackInventory ?? vd.trackInventory ?? false;
        const qty = raw.inventory.get(`${v.id}:${loc}`);
        const soldOut = override?.soldOut === true || (tracked && (qty ?? 0) <= 0);
        (soldOut ? soldOutAt : availableAt).push(loc);
      }
      variations.push({ id: v.id, name: vd.name ?? 'Regular', price: cents(vd.priceMoney), availableAt, soldOutAt });
    }
    if (variations.length === 0) continue;

    const modifierLists: ModifierList[] = [];
    for (const info of data.modifierListInfo ?? []) {
      if (info.enabled === false) continue;
      const list = byId.get(info.modifierListId);
      if (list?.type !== 'MODIFIER_LIST' || !list.modifierListData || list.modifierListData.hiddenFromCustomer) continue;
      const ld = list.modifierListData;
      const modifiers: Modifier[] = (ld.modifiers ?? [])
        .filter((m) => m.type === 'MODIFIER' && m.id && m.modifierData && !m.modifierData.hiddenOnline && !m.isDeleted)
        .map((m) => ({
          id: m.id!,
          name: (m.type === 'MODIFIER' && m.modifierData?.name) || 'Option',
          price: m.type === 'MODIFIER' ? cents(m.modifierData?.priceMoney) : 0,
        }));
      if (modifiers.length === 0) continue;
      const min = Number(info.minSelectedModifiers ?? ld.minSelectedModifiers ?? 0);
      const maxRaw = Number(info.maxSelectedModifiers ?? ld.maxSelectedModifiers ?? (ld.selectionType === 'SINGLE' ? 1 : 0));
      modifierLists.push({
        id: list.id,
        name: ld.name ?? 'Options',
        minSelected: Math.max(0, min),
        maxSelected: maxRaw < 0 ? 0 : maxRaw,
        modifiers,
      });
    }

    let slug = slugify(data.name) || obj.id.toLowerCase();
    if (usedSlugs.has(slug)) slug = `${slug}-${obj.id.slice(-6).toLowerCase()}`;
    usedSlugs.add(slug);

    const prices = variations.map((v) => v.price);
    items.push({
      id: obj.id,
      slug,
      name: data.name,
      description: data.descriptionPlaintext ?? data.description ?? '',
      categoryIds: [...new Set([...(data.categories ?? []).map((c) => c.id!), data.categoryId].filter((c): c is string => Boolean(c)))],
      imageUrls: (data.imageIds ?? []).map(imageUrl).filter((u): u is string => Boolean(u)),
      priceRange: { min: Math.min(...prices), max: Math.max(...prices) },
      variations,
      modifierLists,
      soldAt,
    });
  }

  const usedCategoryIds = new Set(items.flatMap((i) => i.categoryIds));
  const categories: Category[] = raw.objects
    .filter((o): o is Square.CatalogObject.Category => o.type === 'CATEGORY' && !o.isDeleted && !!o.id && usedCategoryIds.has(o.id))
    .map((o) => ({ id: o.id!, name: o.categoryData?.name ?? 'Other' }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { items, categories, locations, fetchedAt: new Date().toISOString() };
}

// ── Fetching from Square ──────────────────────────────────────────────
export async function fetchRawCatalog(square: SquareClient, pickupIds: string[]): Promise<RawCatalog> {
  const objects: Square.CatalogObject[] = [];
  for await (const obj of await square.catalog.list({ types: 'ITEM,IMAGE,CATEGORY,MODIFIER_LIST' })) {
    objects.push(obj);
  }
  const locations = (await square.locations.list()).locations ?? [];

  // Only variations that track stock need inventory counts.
  const tracked = objects.flatMap((o) =>
    o.type === 'ITEM'
      ? (o.itemData?.variations ?? [])
          .filter(
            (v) =>
              v.type === 'ITEM_VARIATION' &&
              (v.itemVariationData?.trackInventory || v.itemVariationData?.locationOverrides?.some((ov) => ov.trackInventory)),
          )
          .map((v) => v.id)
          .filter((id): id is string => Boolean(id))
      : [],
  );
  const inventory = new Map<string, number>();
  if (tracked.length && pickupIds.length) {
    for (let i = 0; i < tracked.length; i += 500) {
      const page = await square.inventory.batchGetCounts({
        catalogObjectIds: tracked.slice(i, i + 500),
        locationIds: pickupIds,
        states: ['IN_STOCK'],
      });
      for await (const count of page) {
        if (count.catalogObjectId && count.locationId) {
          inventory.set(`${count.catalogObjectId}:${count.locationId}`, Number(count.quantity ?? 0));
        }
      }
    }
  }
  return { objects, locations, inventory };
}

// ── Cached access (per Lambda container) ──────────────────────────────
const TTL_MS = 60_000;
let cached: { at: number; value: Promise<Catalog> } | undefined;

/** The catalog, refreshed at most once a minute, so Square edits show up within about a minute. */
export function getCatalog(square: () => Promise<SquareClient>): Promise<Catalog> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const value = square()
      .then((client) => fetchRawCatalog(client, pickupLocationIds))
      .then((raw) => normalizeCatalog(raw, pickupLocationIds, onlineChannelId));
    value.catch(() => (cached = undefined));
    cached = { at: Date.now(), value };
  }
  return cached.value;
}
