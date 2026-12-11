/* eslint-disable @typescript-eslint/no-explicit-any -- loose JSON in tests */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Square, SquareClient } from 'square'
import { createApp } from './app.ts'
import { clientIp, createSessionToken, MAX_FAILS_PER_IP, MAX_FAILS_TOTAL, SESSION_SECONDS, verifySessionToken } from './auth.ts'
import { hashPassword, verifyPassword } from './password.ts'
import { clearSettingsCache, defaultSettings, settingsSchema } from './settings.ts'
import { MemoryStore } from './store.ts'

const PASSWORD = 'correct horse battery staple 42'
const SESSION_SECRET = 'test-session-secret'
const COPPELL = 'LOC_COPPELL'
const LAKE = 'LOC_LAKE'
let hash: string

const squareObjects: Square.CatalogObject[] = [
  {
    type: 'ITEM',
    id: 'ITEM_CC',
    presentAtAllLocations: true,
    itemData: { name: 'Chocolate Chip', variations: [{ type: 'ITEM_VARIATION', id: 'V1', itemVariationData: { name: '6pc', priceMoney: { amount: 3000n, currency: 'USD' } } }] },
  },
  { type: 'ITEM', id: 'ITEM_OLD', itemData: { name: 'Old item', isArchived: true } },
]
const squareLocations: Square.Location[] = [
  { id: COPPELL, name: 'Coppell', status: 'ACTIVE', timezone: 'America/Chicago' },
  { id: LAKE, name: 'Lake Worth', status: 'ACTIVE', timezone: 'America/Chicago' },
]
const fakeSquare = {
  catalog: { list: async () => (async function* () { yield* squareObjects })() },
  locations: { list: async () => ({ locations: squareLocations }) },
  inventory: { batchGetCounts: async () => [] },
} as unknown as SquareClient

beforeAll(async () => {
  hash = await hashPassword(PASSWORD, { logN: 10, r: 8, p: 1 }) // weak params: fast tests
})

let store: MemoryStore
let app: ReturnType<typeof createApp>
beforeEach(() => {
  clearSettingsCache()
  store = new MemoryStore()
  app = createApp({
    store: () => store,
    square: async () => fakeSquare,
    secret: async (name) => (name === 'admin-password-hash' ? hash : SESSION_SECRET),
    initialLocationIds: [COPPELL, LAKE],
  })
})

const json = (method: string, body?: unknown, headers: Record<string, string> = {}) => ({
  method,
  headers: { 'content-type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
})

async function login(password = PASSWORD, ip = '203.0.113.7:4444') {
  return app.request('/api/admin/login', json('POST', { password }, { 'cloudfront-viewer-address': ip }))
}

async function signedInCookie() {
  const res = await login()
  return res.headers.get('set-cookie')!.split(';')[0]
}

describe('password hashing', () => {
  it('accepts the right password and rejects others', async () => {
    expect(hash).toMatch(/^scrypt\$10\$8\$1\$/)
    expect(await verifyPassword(PASSWORD, hash)).toBe(true)
    expect(await verifyPassword(PASSWORD + 'x', hash)).toBe(false)
    expect(await verifyPassword(PASSWORD, 'garbage')).toBe(false)
  })
})

describe('session tokens', () => {
  it('verifies, and rejects tampered, wrongly signed or expired tokens', () => {
    const now = Date.now()
    const token = createSessionToken(SESSION_SECRET, now)
    expect(verifySessionToken(token, SESSION_SECRET, now)).toBe(true)
    expect(verifySessionToken(token, 'other-secret', now)).toBe(false)
    expect(verifySessionToken(token.replace(/^./, 'x'), SESSION_SECRET, now)).toBe(false)
    expect(verifySessionToken(token, SESSION_SECRET, now + (SESSION_SECONDS + 1) * 1000)).toBe(false)
    expect(verifySessionToken(undefined, SESSION_SECRET)).toBe(false)
  })

  it('reads the visitor IP from CloudFront-Viewer-Address', () => {
    expect(clientIp('203.0.113.7:4444')).toBe('203.0.113.7')
    expect(clientIp('2001:db8::1:4444')).toBe('2001:db8::1')
    expect(clientIp(undefined)).toBe('unknown')
  })
})

describe('admin login', () => {
  it('rejects a wrong password', async () => {
    const res = await login('nope')
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('signs in with the right password and sets a locked-down cookie', async () => {
    const res = await login()
    expect(res.status).toBe(200)
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/^csb_admin=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/SameSite=Strict/)
    expect(cookie).toMatch(/Path=\/api\/admin/)
    const session = await app.request('/api/admin/session', { headers: { cookie: cookie.split(';')[0] } })
    expect(await session.json()).toEqual({ signedIn: true })
  })

  it('blocks an IP after too many failures, even with the right password', async () => {
    for (let i = 0; i < MAX_FAILS_PER_IP; i++) expect((await login('wrong')).status).toBe(401)
    const blocked = await login()
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBeTruthy()
    // Another visitor is not affected.
    expect((await login(PASSWORD, '198.51.100.9:1')).status).toBe(200)
  })

  it('blocks everyone after too many failures in total', async () => {
    for (let i = 0; i < MAX_FAILS_TOTAL; i++) await login('wrong', `198.51.100.${i}:1`)
    expect((await login(PASSWORD, '192.0.2.1:1')).status).toBe(429)
  })

  it('reports signed out (not an error) before the password is set up', async () => {
    const fresh = createApp({
      store: () => store,
      square: async () => fakeSquare,
      secret: async () => {
        throw new Error('ParameterNotFound')
      },
      initialLocationIds: [],
    })
    const forged = `csb_admin=${createSessionToken('anything')}`
    expect(await (await fresh.request('/api/admin/session', { headers: { cookie: forged } })).json()).toEqual({ signedIn: false })
    expect((await fresh.request('/api/admin/settings', { headers: { cookie: forged } })).status).toBe(401)
    expect((await fresh.request('/api/admin/login', json('POST', { password: 'x' }))).status).toBe(503)
  })

  it('requires JSON for changes', async () => {
    const res = await app.request('/api/admin/login', { method: 'POST', body: `password=${PASSWORD}`, headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect(res.status).toBe(415)
  })

  it('signs out', async () => {
    const res = await app.request('/api/admin/logout', json('POST', {}, { cookie: await signedInCookie() }))
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toMatch(/csb_admin=;.*Max-Age=0/)
  })
})

describe('admin settings', () => {
  it('needs a signed-in admin', async () => {
    expect((await app.request('/api/admin/settings')).status).toBe(401)
    expect((await app.request('/api/admin/settings', json('PUT', {}))).status).toBe(401)
    const forged = `csb_admin=${createSessionToken('wrong-secret')}`
    expect((await app.request('/api/admin/settings', { headers: { cookie: forged } })).status).toBe(401)
  })

  it('starts from the current pickup settings and lists Square locations and items', async () => {
    const res = await app.request('/api/admin/settings', { headers: { cookie: await signedInCookie() } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json() as any)
    expect(body.settings.version).toBe(0)
    expect(body.settings.locations.map((l: { leadDays: number; maxDaysAhead: number }) => [l.leadDays, l.maxDaysAhead])).toEqual([
      [2, 14],
      [3, 15],
    ])
    expect(body.settings.locations[0].windows).toEqual([{ weekday: 6, start: '12:00', end: '13:00' }])
    expect(body.settings.locations[1].windows).toEqual([{ weekday: 0, start: '14:00', end: '15:00' }])
    expect(body.squareLocations.map((l: { id: string }) => l.id)).toEqual([COPPELL, LAKE])
    expect(body.items).toEqual([{ id: 'ITEM_CC', name: 'Chocolate Chip' }])
  })

  it('saves valid settings and refuses stale or invalid ones', async () => {
    const cookie = await signedInCookie()
    const settings = defaultSettings([COPPELL, LAKE])
    settings.locations[0].leadDays = 4
    settings.featuredItemIds = ['ITEM_CC']
    const { version: _v, updatedAt: _u, ...body } = settings

    const saved = await app.request('/api/admin/settings', json('PUT', { settings: body, version: 0 }, { cookie }))
    expect(saved.status).toBe(200)
    expect(((await saved.json() as any)).settings.version).toBe(1)
    expect(store.settings?.locations[0].leadDays).toBe(4)

    const stale = await app.request('/api/admin/settings', json('PUT', { settings: body, version: 0 }, { cookie }))
    expect(stale.status).toBe(409)

    body.locations[0].windows = [{ weekday: 6, start: '13:00', end: '12:00' }]
    const invalid = await app.request('/api/admin/settings', json('PUT', { settings: body, version: 1 }, { cookie }))
    expect(invalid.status).toBe(400)
    expect(((await invalid.json() as any)).issues[0]).toEqual({ path: 'locations.0.windows.0.end', message: 'End time must be after start time' })
  })
})

describe('settings validation', () => {
  const base = () => {
    const { version: _v, updatedAt: _u, ...s } = defaultSettings([COPPELL, LAKE])
    return s
  }
  it('accepts the defaults', () => expect(settingsSchema.safeParse(base()).success).toBe(true))
  it('rejects bad dates, time zones, times and duplicate locations', () => {
    const cases = [
      (s: ReturnType<typeof base>) => (s.locations[0].closedDates = ['2026-02-30']),
      (s: ReturnType<typeof base>) => (s.locations[0].timeZone = 'Mars/Olympus'),
      (s: ReturnType<typeof base>) => (s.locations[0].cutoffTime = '24:00'),
      (s: ReturnType<typeof base>) => (s.locations[1].squareLocationId = COPPELL),
      (s: ReturnType<typeof base>) => (s.locations[0].leadDays = -1),
    ]
    for (const change of cases) {
      const s = base()
      change(s)
      expect(settingsSchema.safeParse(s).success).toBe(false)
    }
  })
})

describe('public catalog with settings', () => {
  it('uses enabled locations, their instructions and featured items', async () => {
    const settings = defaultSettings([COPPELL, LAKE])
    settings.locations[1].enabled = false
    settings.featuredItemIds = ['ITEM_CC', 'ITEM_GONE']
    store.settings = { ...settings, version: 1 }
    const res = await app.request('/api/catalog')
    const catalog = (await res.json() as any)
    expect(catalog.locations.map((l: { id: string }) => l.id)).toEqual([COPPELL])
    expect(catalog.locations[0].instructions).toMatch(/^Upon arrival park anywhere/)
    expect(catalog.featuredItemIds).toEqual(['ITEM_CC'])
  })
})

describe('pickup dates route', () => {
  afterEach(() => vi.useRealTimers())

  it('lists the slots for an enabled location', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-12T02:15:00Z')) // Fri 12/11/2026 8:15 PM Central
    const res = await app.request(`/api/pickup-dates?location=${COPPELL}`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as any
    expect(body.timeZone).toBe('America/Chicago')
    expect(body.slots[0]).toMatchObject({ date: '2026-12-19', start: '12:00', end: '13:00', pickupAt: '2026-12-19T18:00:00.000Z' })
  })

  it('rejects unknown or disabled locations', async () => {
    const settings = defaultSettings([COPPELL, LAKE])
    settings.locations[1].enabled = false
    store.settings = { ...settings, version: 1 }
    expect((await app.request('/api/pickup-dates?location=NOPE')).status).toBe(404)
    expect((await app.request('/api/pickup-dates')).status).toBe(404)
    expect((await app.request(`/api/pickup-dates?location=${LAKE}`)).status).toBe(404)
  })
})
