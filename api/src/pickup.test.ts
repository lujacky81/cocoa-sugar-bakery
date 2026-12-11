import { describe, expect, it } from 'vitest'
import { addDays, availablePickupSlots, fromLocal, isSlotAvailable, toLocal } from './pickup.ts'
import { defaultSettings } from './settings.ts'
import type { LocationSettings } from './settings-types.ts'

const [coppell, lakeWorth] = defaultSettings(['COPPELL', 'LAKE']).locations
const TZ = 'America/Chicago'
/** A Central-time wall clock moment, e.g. at('2026-12-11', '20:15'). */
const at = (date: string, time: string) => fromLocal(date, time, TZ)
const dates = (loc: LocationSettings, now: Date) => availablePickupSlots(loc, now).map((s) => s.date)

describe('time zone helpers', () => {
  it('converts wall-clock times both ways, across daylight saving', () => {
    expect(at('2026-12-11', '20:15').toISOString()).toBe('2026-12-12T02:15:00.000Z') // CST, UTC-6
    expect(at('2027-03-20', '12:00').toISOString()).toBe('2027-03-20T17:00:00.000Z') // CDT, UTC-5
    expect(toLocal(new Date('2027-03-14T08:30:00Z'), TZ)).toEqual({ date: '2027-03-14', time: '03:30' }) // just after the spring change
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
  })
})

describe('required pickup cases (PLAN.md section 5)', () => {
  it('Coppell, ordered Fri 12/11/2026 8:15 PM: earliest pickup Sat 12/19 12:00-1:00 PM', () => {
    const [first] = availablePickupSlots(coppell, at('2026-12-11', '20:15'))
    expect(first).toMatchObject({ date: '2026-12-19', weekday: 6, start: '12:00', end: '13:00', durationMinutes: 60 })
    expect(first.pickupAt).toBe('2026-12-19T18:00:00.000Z')
  })

  it('Lake Worth, ordered Fri 12/11/2026 8:30 PM: earliest pickup Sun 12/20 2:00-3:00 PM', () => {
    const [first] = availablePickupSlots(lakeWorth, at('2026-12-11', '20:30'))
    expect(first).toMatchObject({ date: '2026-12-20', weekday: 0, start: '14:00', end: '15:00' })
    expect(first.pickupAt).toBe('2026-12-20T20:00:00.000Z')
  })

  it('Coppell: Thu 11:59 PM still gets that Saturday; Fri 12:00 AM does not', () => {
    expect(dates(coppell, at('2026-12-17', '23:59'))[0]).toBe('2026-12-19')
    expect(dates(coppell, new Date(at('2026-12-17', '23:59').getTime() + 59_000))[0]).toBe('2026-12-19') // 11:59:59 PM
    expect(dates(coppell, at('2026-12-18', '00:00'))[0]).toBe('2026-12-26')
  })

  it('Coppell, ordering on a Saturday: the Saturday 14 days out is offered (the last day counts)', () => {
    expect(dates(coppell, at('2026-12-12', '10:00'))).toEqual(['2026-12-19', '2026-12-26'])
  })

  it('Lake Worth, ordering on a Saturday: the Sunday 15 days out is offered', () => {
    expect(dates(lakeWorth, at('2026-12-12', '10:00'))).toEqual(['2026-12-20', '2026-12-27'])
    // One day less of range and that Sunday drops off.
    expect(dates({ ...lakeWorth, maxDaysAhead: 14 }, at('2026-12-12', '10:00'))).toEqual(['2026-12-20'])
  })

  it('never offers a closed date', () => {
    const loc = { ...coppell, closedDates: ['2026-12-19'] }
    // Ordering Sat 12/12, both 12/19 and 12/26 are in range; 12/19 is closed.
    expect(dates(loc, at('2026-12-12', '10:00'))).toEqual(['2026-12-26'])
    expect(isSlotAvailable(loc, '2026-12-19', '12:00', at('2026-12-12', '10:00'))).toBeUndefined()
    // Ordering Fri 12/11 night, 12/19 is the only Saturday in range, so nothing is left.
    expect(dates(loc, at('2026-12-11', '20:15'))).toEqual([])
  })

  it('keeps deadlines on local wall-clock time across daylight-saving changes', () => {
    // Spring forward on Sun 3/14/2027. Sat 3/20 pickup: order by Thu 3/18 11:59 PM CDT (04:59 UTC Fri).
    expect(dates(coppell, new Date('2027-03-19T04:59:30Z'))[0]).toBe('2027-03-20')
    expect(dates(coppell, new Date('2027-03-19T05:00:00Z'))[0]).toBe('2027-03-27')
    const [slot] = availablePickupSlots(coppell, new Date('2027-03-19T04:59:30Z'))
    expect(slot.pickupAt).toBe('2027-03-20T17:00:00.000Z') // 12:00 PM CDT
    expect(slot.orderBy).toBe('2027-03-19T04:59:59.999Z')
    // Fall back on Sun 11/7/2027. Sat 11/13 pickup: order by Thu 11/11 11:59 PM CST (05:59 UTC Fri).
    expect(dates(coppell, new Date('2027-11-12T05:59:30Z'))[0]).toBe('2027-11-13')
    expect(dates(coppell, new Date('2027-11-12T06:00:00Z'))[0]).toBe('2027-11-20')
    // Lake Worth's Sunday pickup on the day the clocks change keeps its 2:00 PM local time.
    const [sunday] = availablePickupSlots(lakeWorth, at('2027-03-10', '12:00'))
    expect(sunday).toMatchObject({ date: '2027-03-14', start: '14:00' })
    expect(sunday.pickupAt).toBe('2027-03-14T19:00:00.000Z') // 2:00 PM CDT
  })
})

describe('other rules', () => {
  it('offers nothing when pickup is turned off or no windows are set', () => {
    expect(availablePickupSlots({ ...coppell, enabled: false }, at('2026-12-11', '20:15'))).toEqual([])
    expect(availablePickupSlots({ ...coppell, windows: [] }, at('2026-12-11', '20:15'))).toEqual([])
  })

  it('offers every window on a day, in time order', () => {
    const loc: LocationSettings = {
      ...coppell,
      windows: [
        { weekday: 6, start: '15:00', end: '16:00' },
        { weekday: 6, start: '12:00', end: '13:00' },
      ],
    }
    expect(availablePickupSlots(loc, at('2026-12-11', '20:15')).slice(0, 2).map((s) => s.start)).toEqual(['12:00', '15:00'])
  })

  it('with no lead time, offers later windows today but not ones that already started', () => {
    const loc: LocationSettings = {
      ...coppell,
      leadDays: 0,
      windows: [
        { weekday: 6, start: '10:00', end: '11:00' },
        { weekday: 6, start: '14:00', end: '15:00' },
      ],
    }
    const slots = availablePickupSlots(loc, at('2026-12-12', '12:30'))
    expect(slots[0]).toMatchObject({ date: '2026-12-12', start: '14:00' })
  })

  it('checks a chosen slot for checkout', () => {
    const now = at('2026-12-11', '20:15')
    expect(isSlotAvailable(coppell, '2026-12-19', '12:00', now)?.pickupAt).toBe('2026-12-19T18:00:00.000Z')
    expect(isSlotAvailable(coppell, '2026-12-12', '12:00', now)).toBeUndefined() // deadline passed
    expect(isSlotAvailable(coppell, '2026-12-19', '13:00', now)).toBeUndefined() // no such window
  })
})
