import { describe, expect, it } from 'vitest'
import type { Square } from 'square'
import { normalizeCatalog, slugify, type RawCatalog } from './catalog.ts'

const COPPELL = 'LOC_COPPELL'
const LAKE = 'LOC_LAKE'
const OTHER = 'LOC_DEFAULT'
const usd = (c: number) => ({ amount: BigInt(c), currency: 'USD' as const })

function variation(id: string, name: string, price: number, extra: Partial<Square.CatalogItemVariation> = {}, presence = {}): Square.CatalogObject {
  return { type: 'ITEM_VARIATION', id, presentAtAllLocations: true, ...presence, itemVariationData: { name, priceMoney: usd(price), ...extra } }
}

function raw(objects: Square.CatalogObject[], inventory: [string, number][] = []): RawCatalog {
  return {
    objects,
    locations: [
      { id: OTHER, name: 'Default Test Account', status: 'ACTIVE' },
      { id: LAKE, name: 'Lake Worth', status: 'ACTIVE', address: { addressLine1: '3980 Boat Club Rd', addressLine2: 'Ste 207', locality: 'Lake Worth', administrativeDistrictLevel1: 'TX', postalCode: '76135' } },
      { id: COPPELL, name: 'Coppell', status: 'ACTIVE', phoneNumber: '469-844-8113' },
    ],
    inventory: new Map(inventory),
  }
}

const nuts: Square.CatalogObject = {
  type: 'MODIFIER_LIST',
  id: 'ML_NUTS',
  modifierListData: {
    name: 'Nuts',
    selectionType: 'MULTIPLE',
    modifiers: [
      { type: 'MODIFIER', id: 'M_WALNUT', modifierData: { name: 'Walnut', priceMoney: usd(150) } },
      { type: 'MODIFIER', id: 'M_HIDDEN', modifierData: { name: 'Secret', priceMoney: usd(0), hiddenOnline: true } },
    ],
  },
}

const cookies: Square.CatalogObject = { type: 'CATEGORY', id: 'CAT_COOKIES', categoryData: { name: 'Cookies' } }
const unused: Square.CatalogObject = { type: 'CATEGORY', id: 'CAT_UNUSED', categoryData: { name: 'Unused' } }

function item(id: string, name: string, data: Partial<Square.CatalogItem> = {}, presence = {}): Square.CatalogObject {
  return {
    type: 'ITEM',
    id,
    presentAtAllLocations: true,
    ...presence,
    itemData: {
      name,
      categories: [{ id: 'CAT_COOKIES' }],
      variations: [variation(`${id}_6`, '6pc', 3000), variation(`${id}_12`, '12pc', 5500)],
      ...data,
    },
  }
}

const pickup = [COPPELL, LAKE]

describe('normalizeCatalog', () => {
  it('lists only pickup locations, in configured order, with readable addresses', () => {
    const c = normalizeCatalog(raw([]), pickup)
    expect(c.locations.map((l) => l.id)).toEqual([COPPELL, LAKE])
    expect(c.locations[1].addressLines).toEqual(['3980 Boat Club Rd', 'Ste 207', 'Lake Worth, TX 76135'])
    expect(c.locations[0].phone).toBe('469-844-8113')
  })

  it('builds items with variations, price range, modifiers and used categories only', () => {
    const c = normalizeCatalog(
      raw([cookies, unused, nuts, item('I1', 'Chocolate Chip Cookie', { modifierListInfo: [{ modifierListId: 'ML_NUTS', minSelectedModifiers: 0, maxSelectedModifiers: 2 }] })]),
      pickup,
    )
    expect(c.items).toHaveLength(1)
    const i = c.items[0]
    expect(i.slug).toBe('chocolate-chip-cookie')
    expect(i.priceRange).toEqual({ min: 3000, max: 5500 })
    expect(i.soldAt).toEqual([COPPELL, LAKE])
    expect(i.variations.map((v) => [v.name, v.price, v.availableAt])).toEqual([
      ['6pc', 3000, [COPPELL, LAKE]],
      ['12pc', 5500, [COPPELL, LAKE]],
    ])
    expect(i.modifierLists).toEqual([
      { id: 'ML_NUTS', name: 'Nuts', minSelected: 0, maxSelected: 2, modifiers: [{ id: 'M_WALNUT', name: 'Walnut', price: 150 }] },
    ])
    expect(c.categories).toEqual([{ id: 'CAT_COOKIES', name: 'Cookies' }])
  })

  it('respects items not sold at a location', () => {
    const c = normalizeCatalog(raw([cookies, item('I1', "S'mores Cookie", {}, { absentAtLocationIds: [LAKE] })]), pickup)
    expect(c.items[0].slug).toBe('smores-cookie')
    expect(c.items[0].soldAt).toEqual([COPPELL])
    expect(c.items[0].variations[0].availableAt).toEqual([COPPELL])
  })

  it('handles items present only at listed locations', () => {
    const c = normalizeCatalog(raw([cookies, item('I1', 'Only Lake', {}, { presentAtAllLocations: false, presentAtLocationIds: [LAKE] })]), pickup)
    expect(c.items[0].soldAt).toEqual([LAKE])
  })

  it('marks sold-out variations from location overrides and from tracked stock', () => {
    const c = normalizeCatalog(
      raw(
        [
          cookies,
          item('I1', 'Key Lime', {
            variations: [
              variation('V6', '6pc', 4500, { trackInventory: true }),
              variation('V12', '12pc', 8000, { locationOverrides: [{ locationId: LAKE, soldOut: true }] }),
            ],
          }),
        ],
        [[`V6:${COPPELL}`, 5]], // V6 has stock at Coppell only; none recorded at Lake Worth
      ),
      pickup,
    )
    const [v6, v12] = c.items[0].variations
    expect(v6.availableAt).toEqual([COPPELL])
    expect(v6.soldOutAt).toEqual([LAKE])
    expect(v12.availableAt).toEqual([COPPELL])
    expect(v12.soldOutAt).toEqual([LAKE])
  })

  it('skips archived, deleted and off-channel items', () => {
    const objects = [
      cookies,
      item('I1', 'Archived', { isArchived: true }),
      { ...item('I2', 'Deleted'), isDeleted: true },
      item('I3', 'Online', { channels: ['CH_ONLINE'] }),
      item('I4', 'Not online', { channels: ['CH_POS'] }),
    ]
    expect(normalizeCatalog(raw(objects), pickup).items.map((i) => i.name)).toEqual(['Online', 'Not online'])
    expect(normalizeCatalog(raw(objects), pickup, 'CH_ONLINE').items.map((i) => i.name)).toEqual(['Online'])
  })

  it('leaves out sizes priced at the register, and items with only those', () => {
    const objects = [
      cookies,
      item('I1', 'Mixed', { variations: [variation('I1_6', '6pc', 3000), variation('I1_C', 'Custom', 0, { pricingType: 'VARIABLE_PRICING', priceMoney: undefined })] }),
      item('I2', 'Custom cake', { variations: [variation('I2_C', 'Custom', 0, { pricingType: 'VARIABLE_PRICING', priceMoney: undefined })] }),
    ]
    const items = normalizeCatalog(raw(objects), pickup).items
    expect(items.map((i) => i.name)).toEqual(['Mixed'])
    expect(items[0].variations.map((v) => v.name)).toEqual(['6pc'])
  })

  it('merges categories that share a name', () => {
    const cookies2: Square.CatalogObject = { type: 'CATEGORY', id: 'CAT_COOKIES_2', categoryData: { name: 'cookies ' } }
    const objects = [cookies, cookies2, item('I1', 'A'), item('I2', 'B', { categories: [{ id: 'CAT_COOKIES_2' }] })]
    const catalog = normalizeCatalog(raw(objects), pickup)
    expect(catalog.categories).toEqual([{ id: 'CAT_COOKIES', name: 'Cookies' }])
    expect(catalog.items.map((i) => i.categoryIds)).toEqual([['CAT_COOKIES'], ['CAT_COOKIES']])
  })

  it('keeps slugs unique', () => {
    const c = normalizeCatalog(raw([cookies, item('AAAAAA111111', 'Brownie'), item('BBBBBB222222', 'Brownie')]), pickup)
    expect(new Set(c.items.map((i) => i.slug)).size).toBe(2)
  })
})

describe('slugify', () => {
  it('makes URL-safe slugs', () => {
    expect(slugify('Da Birthday Cookie')).toBe('da-birthday-cookie')
    expect(slugify('Crème Brûlée!')).toBe('creme-brulee')
  })
})
