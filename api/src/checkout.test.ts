/* eslint-disable @typescript-eslint/no-explicit-any -- loose JSON in tests */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Square, SquareClient } from 'square'
import { createApp } from './app.ts'
import { normalizeCatalog } from './catalog.ts'
import { buildOrder, CheckoutError, durationMinutes, flowText, isoDuration, pickupPaymentNote, redirectUrl, type CheckoutRequest } from './checkout.ts'
import { fromLocal } from './pickup.ts'
import { clearSettingsCache, defaultSettings } from './settings.ts'
import { MemoryStore } from './store.ts'

const COPPELL = 'LOC_COPPELL'
const LAKE = 'LOC_LAKE'
const usd = (c: number) => ({ amount: BigInt(c), currency: 'USD' as const })
const NOW = fromLocal('2026-12-11', '20:15', 'America/Chicago') // Fri 8:15 PM: next Coppell slot is Sat 12/19 12:00

const objects: Square.CatalogObject[] = [
  {
    type: 'MODIFIER_LIST',
    id: 'ML_NUTS',
    modifierListData: {
      name: 'Nuts',
      selectionType: 'MULTIPLE',
      modifiers: [
        { type: 'MODIFIER', id: 'M_WALNUT', modifierData: { name: 'Walnut', priceMoney: usd(150) } },
        { type: 'MODIFIER', id: 'M_PECAN', modifierData: { name: 'Pecan', priceMoney: usd(150) } },
      ],
    },
  },
  {
    type: 'ITEM',
    id: 'I_CC',
    presentAtAllLocations: true,
    itemData: {
      name: 'Chocolate Chip Cookie',
      variations: [
        { type: 'ITEM_VARIATION', id: 'V_CC6', presentAtAllLocations: true, itemVariationData: { name: '6pc', priceMoney: usd(3000) } },
        {
          type: 'ITEM_VARIATION',
          id: 'V_CC12',
          presentAtAllLocations: true,
          itemVariationData: { name: '12pc', priceMoney: usd(5500), locationOverrides: [{ locationId: LAKE, soldOut: true }] },
        },
      ],
      modifierListInfo: [{ modifierListId: 'ML_NUTS', minSelectedModifiers: 0, maxSelectedModifiers: 1 }],
    },
  },
  {
    type: 'ITEM',
    id: 'I_SM',
    presentAtAllLocations: true,
    absentAtLocationIds: [LAKE],
    itemData: {
      name: "S'mores Cookie",
      variations: [{ type: 'ITEM_VARIATION', id: 'V_SM6', presentAtAllLocations: true, absentAtLocationIds: [LAKE], itemVariationData: { name: '6pc', priceMoney: usd(4500) } }],
    },
  },
]
const locations: Square.Location[] = [
  { id: COPPELL, name: 'Apartment Pickup', status: 'ACTIVE', address: { addressLine1: '3333 Bleecker St', locality: 'Coppell', administrativeDistrictLevel1: 'TX', postalCode: '75019' } },
  { id: LAKE, name: 'Lake Worth Pickup', status: 'ACTIVE', address: { locality: 'Lake Worth' } },
]
const settings = defaultSettings([COPPELL, LAKE])
const catalog = normalizeCatalog({ objects, locations, inventory: new Map() }, [COPPELL, LAKE])
const coppell = settings.locations[0]
const lake = settings.locations[1]

const cart = (over: Partial<CheckoutRequest> = {}): CheckoutRequest => ({
  locationId: COPPELL,
  slot: { date: '2026-12-19', start: '12:00' },
  items: [{ variationId: 'V_CC12', modifierIds: ['M_WALNUT'], quantity: 2 }],
  ...over,
})

function expectError(fn: () => unknown, status: number, message: RegExp) {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(CheckoutError)
    expect((err as CheckoutError).status).toBe(status)
    expect((err as Error).message).toMatch(message)
    return
  }
  throw new Error('expected a CheckoutError')
}

describe('pickupPaymentNote', () => {
  it('reads as one paragraph: time, address, then the instructions', () => {
    const order = buildOrder(cart(), catalog, coppell, NOW)
    const note = pickupPaymentNote(order, catalog, { ...coppell, instructions: '  Text us with:\nName on the order \nColor of your car\n\n\n\nWe will bring it out!\n' })
    expect(note).toBe('PICKUP: Sat, Dec 19, 12:00 PM – 1:00 PM at 3333 Bleecker St, Coppell, TX 75019. Text us with: Name on the order, Color of your car. We will bring it out!')
  })

  it('turns the real instructions into tidy sentences', () => {
    expect(flowText(coppell.instructions)).toBe(
      'Upon arrival park anywhere on the street and text/call 469-844-8113 with the following info: Name on the order, Color of your car, Brand of your car. We will bring your order to you!',
    )
    expect(flowText('Find Suite 207.\nText us when here')).toBe('Find Suite 207. Text us when here')
    expect(flowText('')).toBe('')
  })

  it('stays within Square\'s 500 characters', () => {
    const order = buildOrder(cart(), catalog, coppell, NOW)
    const note = pickupPaymentNote(order, catalog, { ...coppell, instructions: 'x'.repeat(900) })
    expect(note.length).toBe(500)
    expect(note.endsWith('…')).toBe(true)
  })

  it('reads Square durations', () => {
    expect([durationMinutes('PT1H'), durationMinutes('PT90M'), durationMinutes('PT1H30M'), durationMinutes(undefined)]).toEqual([60, 90, 90, 0])
  })
})

describe('buildOrder', () => {
  it('builds a Square pickup order from catalog IDs only (no prices)', () => {
    const order = buildOrder(cart(), catalog, coppell, NOW)
    expect(order).toEqual({
      locationId: COPPELL,
      lineItems: [{ catalogObjectId: 'V_CC12', quantity: '2', modifiers: [{ catalogObjectId: 'M_WALNUT', quantity: '1' }] }],
      fulfillments: [
        {
          type: 'PICKUP',
          state: 'PROPOSED',
          pickupDetails: { scheduleType: 'SCHEDULED', pickupAt: '2026-12-19T18:00:00.000Z', pickupWindowDuration: 'PT1H', note: 'Website order' },
        },
      ],
    })
    expect(JSON.stringify(order)).not.toMatch(/price|amount/i)
  })

  it('refuses a pickup time that has closed or never existed', () => {
    expectError(() => buildOrder(cart({ slot: { date: '2026-12-12', start: '12:00' } }), catalog, coppell, NOW), 409, /no longer available/)
    expectError(() => buildOrder(cart({ slot: { date: '2026-12-19', start: '15:00' } }), catalog, coppell, NOW), 409, /no longer available/)
  })

  it('refuses items that are sold out or not sold at the location', () => {
    const atLake = { locationId: LAKE, slot: { date: '2026-12-20', start: '14:00' } }
    expectError(() => buildOrder(cart(atLake), catalog, lake, NOW), 409, /Chocolate Chip Cookie \(12pc\) is sold out/)
    expectError(
      () => buildOrder(cart({ ...atLake, items: [{ variationId: 'V_SM6', modifierIds: [], quantity: 1 }] }), catalog, lake, NOW),
      409,
      /S'mores Cookie \(6pc\) is not available/,
    )
    expect(buildOrder(cart({ ...atLake, items: [{ variationId: 'V_CC6', modifierIds: [], quantity: 1 }] }), catalog, lake, NOW).locationId).toBe(LAKE)
  })

  it('refuses unknown items, foreign or too many options, and disabled locations', () => {
    expectError(() => buildOrder(cart({ items: [{ variationId: 'V_GONE', modifierIds: [], quantity: 1 }] }), catalog, coppell, NOW), 409, /no longer on the menu/)
    expectError(() => buildOrder(cart({ items: [{ variationId: 'V_SM6', modifierIds: ['M_WALNUT'], quantity: 1 }] }), catalog, coppell, NOW), 409, /no longer offered/)
    expectError(() => buildOrder(cart({ items: [{ variationId: 'V_CC6', modifierIds: ['M_WALNUT', 'M_PECAN'], quantity: 1 }] }), catalog, coppell, NOW), 400, /at most 1 nuts/)
    expectError(() => buildOrder(cart({ items: [{ variationId: 'V_CC6', modifierIds: ['M_WALNUT', 'M_WALNUT'], quantity: 1 }] }), catalog, coppell, NOW), 400, /twice/)
    expectError(() => buildOrder(cart(), catalog, { ...coppell, enabled: false }, NOW), 400, /location is not available/)
    expectError(() => buildOrder(cart(), catalog, undefined, NOW), 400, /location is not available/)
  })

  it('formats durations and picks a safe redirect', () => {
    expect(isoDuration(60)).toBe('PT1H')
    expect(isoDuration(90)).toBe('PT90M')
    const allowed = ['https://cocoasugar.example', 'http://localhost:5173']
    expect(redirectUrl('http://localhost:5173', allowed)).toBe('http://localhost:5173/order/confirmation')
    expect(redirectUrl('https://evil.example', allowed)).toBe('https://cocoasugar.example/order/confirmation')
    expect(redirectUrl(undefined, allowed)).toBe('https://cocoasugar.example/order/confirmation')
    expect(() => redirectUrl('https://cocoasugar.example', [])).toThrow(/SITE_URLS/)
  })
})

describe('checkout and order routes', () => {
  let created: any[]
  let app: ReturnType<typeof createApp>
  const paidOrder: Square.Order = {
    id: 'ORDER1234567890',
    locationId: COPPELL,
    state: 'OPEN',
    tenders: [{ type: 'CARD' }],
    lineItems: [{ name: 'Chocolate Chip Cookie', variationName: '12pc', quantity: '2', modifiers: [{ name: 'Walnut' }], totalMoney: usd(11300) }],
    fulfillments: [{ type: 'PICKUP', pickupDetails: { pickupAt: '2026-12-19T18:00:00Z', pickupWindowDuration: 'PT1H', recipient: { displayName: 'Pat Doe', phoneNumber: '+15555550100' } } }],
    totalMoney: usd(11300),
  }

  beforeEach(() => {
    clearSettingsCache()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    created = []
    const fakeSquare = {
      catalog: { list: async () => (async function* () { yield* objects })() },
      locations: { list: async () => ({ locations }) },
      inventory: { batchGetCounts: async () => [] },
      checkout: {
        paymentLinks: {
          create: async (req: any) => {
            created.push(req)
            return { paymentLink: { url: 'https://sandbox.square.link/u/test', orderId: 'ORDER1234567890' } }
          },
        },
      },
      orders: {
        get: async ({ orderId }: { orderId: string }) => {
          if (orderId === 'ORDER1234567890') return { order: paidOrder }
          const { SquareError } = await import('square')
          throw new SquareError({ statusCode: 404, message: 'Not found' })
        },
      },
    } as unknown as SquareClient
    const store = new MemoryStore()
    app = createApp({ store: () => store, square: async () => fakeSquare, secret: async () => 'x', initialLocationIds: [COPPELL, LAKE] })
  })
  afterEach(() => vi.useRealTimers())

  const post = (body: unknown, origin = 'http://localhost:5173') =>
    app.request('/api/checkout', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })

  it('creates a payment link and returns its URL', async () => {
    const res = await post(cart())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: 'https://sandbox.square.link/u/test', orderId: 'ORDER1234567890' })
    expect(created).toHaveLength(1)
    expect(created[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(created[0].order.lineItems[0].catalogObjectId).toBe('V_CC12')
    expect(created[0].paymentNote).toMatch(/^PICKUP: Sat, Dec 19, 12:00 PM – 1:00 PM at 3333 Bleecker St, Coppell, TX 75019\. Upon arrival/)
    expect(created[0].checkoutOptions.redirectUrl).toBe('http://localhost:5173/order/confirmation')
  })

  it('rejects bad requests without calling Square', async () => {
    expect((await post({ ...cart(), items: [] })).status).toBe(400)
    expect((await post({ ...cart(), items: [{ variationId: 'V_CC6', modifierIds: [], quantity: 0 }] })).status).toBe(400)
    expect((await post('nonsense')).status).toBe(400)
    const stale = await post(cart({ slot: { date: '2026-12-12', start: '12:00' } }))
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as any).error).toMatch(/no longer available/)
    expect(created).toHaveLength(0)
  })

  it('returns an order summary without personal details', async () => {
    const res = await app.request('/api/orders/ORDER1234567890')
    expect(res.status).toBe(200)
    const body = (await res.json()) as any
    expect(body).toMatchObject({
      paid: true,
      pickupAt: '2026-12-19T18:00:00Z',
      durationMinutes: 60,
      timeZone: 'America/Chicago',
      total: 11300,
      items: [{ name: 'Chocolate Chip Cookie', variationName: '12pc', quantity: 2, modifiers: ['Walnut'], total: 11300 }],
    })
    expect(body.location.instructions).toMatch(/^Upon arrival park/)
    expect(JSON.stringify(body)).not.toMatch(/Pat Doe|5555550100/)
  })

  it('404s for unknown or malformed order IDs', async () => {
    expect((await app.request('/api/orders/UNKNOWN1234567')).status).toBe(404)
    expect((await app.request('/api/orders/bad!id')).status).toBe(404)
  })
})
