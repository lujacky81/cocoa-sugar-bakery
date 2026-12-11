/* eslint-disable @typescript-eslint/no-explicit-any -- loose JSON in tests */
import { beforeEach, describe, expect, it } from 'vitest'
import type { SquareClient } from 'square'
import { createApp } from './app.ts'
import { createSessionToken } from './auth.ts'
import { addEvents, clearEventsCache, editEvent, eventSchema, importSchema, normalizeDate, normalizeTime, upcomingEvents, type BakeryEvent } from './events.ts'
import { MemoryStore } from './store.ts'

const SESSION_SECRET = 'test-session-secret'

const ev = (over: Partial<BakeryEvent>): BakeryEvent => ({
  id: 'e1',
  name: 'Market',
  date: '2027-01-15',
  startTime: '09:00',
  endTime: '14:00',
  address: '1 Main St, Coppell, TX',
  items: [],
  ...over,
})

describe('normalizeTime', () => {
  it.each([
    ['14:00', '14:00'],
    ['9:30', '09:30'],
    ['2:00 PM', '14:00'],
    ['2pm', '14:00'],
    ['12:00 am', '00:00'],
    ['12 p.m.', '12:00'],
    ['09:00:00', '09:00'],
  ])('%s → %s', (input, out) => expect(normalizeTime(input)).toBe(out))

  it.each(['9', '25:00', '13 pm', '10:75', 'noon', ''])('rejects %s', (input) => expect(normalizeTime(input)).toBeUndefined())
})

describe('normalizeDate', () => {
  it('accepts ISO dates, ISO date-times and US dates', () => {
    expect(normalizeDate('2027-01-15')).toBe('2027-01-15')
    expect(normalizeDate('2027-01-15T09:00:00-06:00')).toBe('2027-01-15')
    expect(normalizeDate('1/5/2027')).toBe('2027-01-05')
  })
  it('rejects impossible or unknown dates', () => {
    expect(normalizeDate('2027-02-30')).toBeUndefined()
    expect(normalizeDate('Jan 5')).toBeUndefined()
  })
})

describe('importSchema', () => {
  it('accepts a list or { events }, other field names, and item objects', () => {
    const one = {
      eventName: 'Coppell Farmers Market',
      eventDate: '2027-03-06',
      start: '8:00 AM',
      end: '12:00 PM',
      location: '768 W Main St, Coppell, TX 75019',
      itemsAvailable: [{ name: 'Chocolate Chip' }, 'Brownies', ''],
    }
    for (const input of [[one], { events: [one] }]) {
      const parsed = importSchema.parse(input)
      expect(parsed).toEqual([
        {
          name: 'Coppell Farmers Market',
          date: '2027-03-06',
          startTime: '08:00',
          endTime: '12:00',
          address: '768 W Main St, Coppell, TX 75019',
          items: ['Chocolate Chip', 'Brownies'],
        },
      ])
    }
  })

  it('ignores any id in the paste and allows no items', () => {
    const parsed = importSchema.parse([{ id: 42, name: 'A', date: '2027-03-06', startTime: '08:00', endTime: '09:00', address: 'x' }])
    expect(parsed[0]).toEqual({ name: 'A', date: '2027-03-06', startTime: '08:00', endTime: '09:00', address: 'x', items: [] })
  })

  it('reports which event and field is wrong', () => {
    const res = importSchema.safeParse([
      { name: 'A', date: '2027-03-06', startTime: '10:00', endTime: '09:00', address: 'x' },
      { name: '', date: 'soon', startTime: '10:00', endTime: '11:00' },
    ])
    expect(res.success).toBe(false)
    const paths = res.error!.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['1.name', '1.date', '1.address']))
    expect(res.error!.issues.some((i) => i.message.includes('End time'))).toBe(false) // only reported once the rest is valid
  })

  it('rejects an end time before the start time', () => {
    const res = importSchema.safeParse([{ name: 'A', date: '2027-03-06', startTime: '10:00', endTime: '09:00', address: 'x' }])
    expect(res.error?.issues[0]).toMatchObject({ path: [0, 'endTime'] })
  })

  it('rejects an empty list', () => {
    expect(importSchema.safeParse([]).success).toBe(false)
    expect(importSchema.safeParse({ events: [] }).success).toBe(false)
  })
})

describe('addEvents', () => {
  const now = new Date('2027-01-10T18:00:00Z')
  let n = 0
  const newId = () => `new${++n}`
  const fields = ({ id: _id, ...f }: BakeryEvent) => f

  it('adds pasted events with new ids and sorts by date and time', () => {
    n = 0
    const r = addEvents([ev({ id: 'a', date: '2027-02-01' })], [fields(ev({ name: 'Later' })), fields(ev({ startTime: '08:00' }))], now, newId)
    expect(r).toMatchObject({ added: 2, skipped: 0 })
    expect(r.events.map((e) => [e.id, e.name, e.startTime])).toEqual([
      ['new2', 'Market', '08:00'],
      ['new1', 'Later', '09:00'],
      ['a', 'Market', '09:00'],
    ])
  })

  it('skips events already on the calendar or pasted twice (same name, date and start time)', () => {
    const r = addEvents([ev({ id: 'a' })], [fields(ev({ name: '  market ' })), fields(ev({ name: 'Other' })), fields(ev({ name: 'Other', endTime: '15:00' }))], now, newId)
    expect(r).toMatchObject({ added: 1, skipped: 2 })
    // A different start time is a different event.
    expect(addEvents([ev({ id: 'a' })], [fields(ev({ startTime: '10:00' }))], now, newId).added).toBe(1)
  })

  it('drops events more than 60 days old', () => {
    const r = addEvents([ev({ id: 'old', date: '2026-11-01' }), ev({ id: 'recent', date: '2026-12-01' })], [], now)
    expect(r.events.map((e) => e.id)).toEqual(['recent'])
  })
})

describe('editEvent', () => {
  const now = new Date('2027-01-10T18:00:00Z')
  it('replaces the fields of one event and re-sorts', () => {
    const events = [ev({ id: 'a', date: '2027-02-01' }), ev({ id: 'b', date: '2027-03-01' })]
    const next = editEvent(events, 'b', { ...ev({}), id: undefined, name: 'Moved', date: '2027-01-20' } as never, now)!
    expect(next.map((e) => [e.id, e.name, e.date])).toEqual([
      ['b', 'Moved', '2027-01-20'],
      ['a', 'Market', '2027-02-01'],
    ])
  })
  it('returns undefined for an unknown id', () => {
    expect(editEvent([ev({ id: 'a' })], 'zzz', ev({}), now)).toBeUndefined()
  })
  it('validates one event, including end after start', () => {
    expect(eventSchema.safeParse({ ...ev({}), endTime: '08:00' }).error?.issues[0]).toMatchObject({ path: ['endTime'] })
  })
})

describe('upcomingEvents', () => {
  it('keeps events until they end, in Central time', () => {
    const events = [ev({ id: 'yesterday', date: '2027-01-09' }), ev({ id: 'today', date: '2027-01-10' }), ev({ id: 'later', date: '2027-01-11' })]
    // 1:30 PM Central: today's 9–2 event is still on.
    expect(upcomingEvents(events, new Date('2027-01-10T19:30:00Z')).map((e) => e.id)).toEqual(['today', 'later'])
    // 2:30 PM Central: it has ended.
    expect(upcomingEvents(events, new Date('2027-01-10T20:30:00Z')).map((e) => e.id)).toEqual(['later'])
  })
})

describe('event routes', () => {
  let store: MemoryStore
  let app: ReturnType<typeof createApp>
  const cookie = `csb_admin=${createSessionToken(SESSION_SECRET)}`
  beforeEach(() => {
    clearEventsCache()
    store = new MemoryStore()
    app = createApp({
      store: () => store,
      square: async () => ({}) as SquareClient,
      secret: async () => SESSION_SECRET,
      initialLocationIds: [],
      requireOriginHeader: false,
    })
  })
  const post = (path: string, body: unknown, withCookie = true) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(withCookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    })
  const future = { name: 'Future Market', date: '2099-05-01', startTime: '09:00', endTime: '13:00', address: '1 Main St', items: ['Brownies'] }

  it('needs an admin session to import, edit or delete', async () => {
    expect((await post('/api/admin/events/import', [future], false)).status).toBe(401)
    const plain = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(future) }
    expect((await app.request('/api/admin/events/x', { method: 'PUT', ...plain })).status).toBe(401)
    expect((await app.request('/api/admin/events/x', { method: 'DELETE', ...plain })).status).toBe(401)
    expect(store.events).toEqual([])
  })

  it('imports, lists publicly, skips a repeat paste, edits and deletes', async () => {
    let res = await post('/api/admin/events/import', [future, { ...future, name: 'Past', date: '2020-01-01' }])
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ added: 2, skipped: 0 })
    expect(store.events.map((e) => e.name)).toEqual(['Future Market']) // the 2020 one is too old to keep
    const id = store.events[0].id
    expect(id).toMatch(/^[0-9a-f-]{36}$/)

    res = await app.request('/api/events')
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    expect(((await res.json()) as any).events).toEqual([{ id, ...future }])

    res = await post('/api/admin/events/import', { events: [{ ...future, items: ['Cookies'] }] })
    expect(await res.json()).toMatchObject({ added: 0, skipped: 1 })
    expect(store.events).toHaveLength(1)

    const put = (eventId: string, body: unknown) =>
      app.request(`/api/admin/events/${eventId}`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) })
    res = await put(id, { ...future, name: 'Renamed Market', startTime: '10:00 AM', items: ['Cookies', 'Brownies'] })
    expect(res.status).toBe(200)
    expect(store.events).toEqual([{ id, ...future, name: 'Renamed Market', startTime: '10:00', items: ['Cookies', 'Brownies'] }])
    expect((await put(id, { ...future, endTime: '08:00' })).status).toBe(400)
    expect((await put('nope', future)).status).toBe(404)

    res = await app.request(`/api/admin/events/${id}`, { method: 'DELETE', headers: { 'content-type': 'application/json', cookie }, body: '{}' })
    expect(res.status).toBe(200)
    expect(((await (await app.request('/api/events')).json()) as any).events).toEqual([])
  })

  it('explains what is wrong with bad JSON', async () => {
    const res = await post('/api/admin/events/import', [{ ...future, startTime: 'morning' }])
    expect(res.status).toBe(400)
    expect(((await res.json()) as any).issues).toEqual([{ path: '0.startTime', message: '"morning" is not a time (use HH:MM)' }])
  })
})
