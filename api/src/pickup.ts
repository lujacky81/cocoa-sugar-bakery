import type { PickupSlot } from './pickup-types.ts'
import type { LocationSettings } from './settings-types.ts'

export type * from './pickup-types.ts'

// Pickup scheduling (PLAN.md section 5). Everything is worked out in the location's time zone using
// plain calendar dates and wall-clock times, so daylight-saving changes never shift a deadline.

interface LocalDateTime {
  date: string // YYYY-MM-DD
  time: string // HH:MM
}

/** The wall-clock date and time at `instant` in `timeZone`. */
export function toLocal(instant: Date, timeZone: string): LocalDateTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  )
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** The UTC instant for a wall-clock date and time in `timeZone`. */
export function fromLocal(date: string, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi)
  // Guess with the offset at that moment, then correct once (handles daylight-saving changes).
  let guess = wallAsUtc - offsetMs(new Date(wallAsUtc), timeZone)
  guess = wallAsUtc - offsetMs(new Date(guess), timeZone)
  return new Date(guess)
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds. */
function offsetMs(instant: Date, timeZone: string): number {
  const local = toLocal(instant, timeZone)
  const [y, mo, d] = local.date.split('-').map(Number)
  const [h, mi] = local.time.split(':').map(Number)
  const truncated = Math.floor(instant.getTime() / 60_000) * 60_000
  return Date.UTC(y, mo - 1, d, h, mi) - truncated
}

/** Calendar arithmetic on "YYYY-MM-DD" (no time zone involved). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

const minutes = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

/**
 * Pickup slots a customer can choose at `now`, earliest first.
 *
 * For each date D from today through today + maxDaysAhead (the last day counts):
 * skip D without a window that weekday or on a closed date; skip D once the order deadline
 * (D − leadDays, at cutoffTime) has passed; otherwise offer every window on D that hasn't started.
 * The deadline is checked to the minute, so a cutoff of 23:59 allows orders until midnight.
 */
export function availablePickupSlots(loc: LocationSettings, now: Date): PickupSlot[] {
  if (!loc.enabled) return []
  const tz = loc.timeZone
  const today = toLocal(now, tz)
  const nowKey = `${today.date} ${today.time}`
  const closed = new Set(loc.closedDates)
  const slots: PickupSlot[] = []

  for (let offset = 0; offset <= loc.maxDaysAhead; offset++) {
    const date = addDays(today.date, offset)
    const weekday = weekdayOf(date)
    const windows = loc.windows.filter((w) => w.weekday === weekday)
    if (windows.length === 0 || closed.has(date)) continue

    const deadlineDate = addDays(date, -loc.leadDays)
    if (nowKey > `${deadlineDate} ${loc.cutoffTime}`) continue

    for (const w of [...windows].sort((a, b) => a.start.localeCompare(b.start))) {
      if (date === today.date && w.start <= today.time) continue // already started
      slots.push({
        date,
        weekday,
        start: w.start,
        end: w.end,
        pickupAt: fromLocal(date, w.start, tz).toISOString(),
        durationMinutes: minutes(w.end) - minutes(w.start),
        orderBy: new Date(fromLocal(deadlineDate, loc.cutoffTime, tz).getTime() + 59_999).toISOString(),
      })
    }
  }
  return slots
}

/** Whether a slot (date + window start) can still be chosen at `now`. Checkout uses this so a stale page can't book a closed slot. */
export function isSlotAvailable(loc: LocationSettings, date: string, start: string, now: Date): PickupSlot | undefined {
  return availablePickupSlots(loc, now).find((s) => s.date === date && s.start === start)
}
