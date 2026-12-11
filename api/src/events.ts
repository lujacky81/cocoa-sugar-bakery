import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { BakeryEvent, EventFields, ImportResult } from './events-types.ts'
import { toLocal } from './pickup.ts'
import type { Store } from './store.ts'

export type * from './events-types.ts'

// Events are pasted into the admin page as JSON exported from the internal planning tool.
// The import is lenient about field names and time formats, because the export is written separately.

export const EVENT_TIME_ZONE = 'America/Chicago'
export const MAX_IMPORT = 200
/** Events that ended more than this many days ago are dropped when events are saved. */
const KEEP_PAST_DAYS = 60

/** "14:00", "2:00 PM", "2pm", "2:00pm" → "14:00". Returns undefined if it isn't a time. */
export function normalizeTime(value: string): string | undefined {
  const m = value.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?$/)
  if (!m) return undefined
  let h = Number(m[1])
  const min = Number(m[2] ?? '0')
  const ampm = m[3]?.[0]
  if (!m[2] && !ampm) return undefined // a bare number like "9" is ambiguous
  if (min > 59) return undefined
  if (ampm) {
    if (h < 1 || h > 12) return undefined
    if (ampm === 'p' && h !== 12) h += 12
    if (ampm === 'a' && h === 12) h = 0
  } else if (h > 23) return undefined
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/** "2027-01-15", "2027-01-15T09:00:00…" or "1/15/2027" → "2027-01-15". */
export function normalizeDate(value: string): string | undefined {
  const v = value.trim()
  let y: number, mo: number, d: number
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/)
  const us = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  else if (us) [y, mo, d] = [Number(us[3]), Number(us[1]), Number(us[2])]
  else return undefined
  const check = new Date(Date.UTC(y, mo - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return undefined
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const text = (max: number) => z.string().trim().max(max)
const pick = (o: Record<string, unknown>, ...keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null)

/** One event as the internal tool might export it. Several field names are accepted for each field. */
const rawEvent = z.preprocess(
  (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    const o = v as Record<string, unknown>
    const items = pick(o, 'items', 'itemsAvailable', 'availableItems', 'products', 'menu')
    return {
      name: pick(o, 'name', 'eventName', 'title'),
      date: pick(o, 'date', 'eventDate'),
      startTime: pick(o, 'startTime', 'start', 'start_time'),
      endTime: pick(o, 'endTime', 'end', 'end_time'),
      address: pick(o, 'address', 'location', 'venue'),
      // Items may be strings or objects with a name.
      items: Array.isArray(items)
        ? items.map((i) => (i && typeof i === 'object' ? (i as Record<string, unknown>).name : i))
        : typeof items === 'string'
          ? items.split(/[\n,]/)
          : items,
    }
  },
  z.object({
    name: text(120).min(1, 'Event name is missing'),
    date: z.string().transform((v, ctx) => normalizeDate(v) ?? (ctx.addIssue({ code: 'custom', message: `"${v}" is not a date (use YYYY-MM-DD)` }), z.NEVER)),
    startTime: z.string().transform((v, ctx) => normalizeTime(v) ?? (ctx.addIssue({ code: 'custom', message: `"${v}" is not a time (use HH:MM)` }), z.NEVER)),
    endTime: z.string().transform((v, ctx) => normalizeTime(v) ?? (ctx.addIssue({ code: 'custom', message: `"${v}" is not a time (use HH:MM)` }), z.NEVER)),
    address: text(300).min(1, 'Address is missing'),
    items: z.array(z.string().trim().max(120)).max(100).default([]).transform((a) => a.filter(Boolean)),
  }),
)

const endAfterStart = (e: EventFields, ctx: z.RefinementCtx, path: (string | number)[]) => {
  if (e.endTime <= e.startTime) ctx.addIssue({ code: 'custom', path, message: 'End time must be after the start time' })
}

/** One event, as the admin edit form sends it. */
export const eventSchema = rawEvent.superRefine((e, ctx) => endAfterStart(e, ctx, ['endTime']))

export const importSchema = z
  .preprocess(
    (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'events' in v ? (v as { events: unknown }).events : v),
    z.array(rawEvent).min(1, 'No events found').max(MAX_IMPORT, `At most ${MAX_IMPORT} events at a time`),
  )
  .superRefine((events, ctx) => events.forEach((e, i) => endAfterStart(e, ctx, [i, 'endTime'])))

export function sortEvents(events: BakeryEvent[]): BakeryEvent[] {
  return [...events].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name))
}

const sameEventKey = (e: EventFields) => `${e.date}|${e.startTime}|${e.name.trim().toLowerCase().replace(/\s+/g, ' ')}`

/** Drop events that ended more than KEEP_PAST_DAYS ago, and sort. */
function tidy(events: BakeryEvent[], now: Date): BakeryEvent[] {
  const keepFrom = addDays(toLocal(now, EVENT_TIME_ZONE).date, -KEEP_PAST_DAYS)
  return sortEvents(events.filter((e) => e.date >= keepFrom))
}

/** Add pasted events as new ones. Any already on the calendar (same name, date and start time) are skipped. */
export function addEvents(existing: BakeryEvent[], pasted: EventFields[], now: Date, newId: () => string = randomUUID): ImportResult {
  const seen = new Set(existing.map(sameEventKey))
  const added: BakeryEvent[] = []
  for (const e of pasted) {
    const key = sameEventKey(e)
    if (seen.has(key)) continue
    seen.add(key)
    added.push({ ...e, id: newId() })
  }
  return { added: added.length, skipped: pasted.length - added.length, events: tidy([...existing, ...added], now) }
}

/** Replace one event's fields. Returns undefined if there's no event with that id. */
export function editEvent(existing: BakeryEvent[], id: string, fields: EventFields, now: Date): BakeryEvent[] | undefined {
  if (!existing.some((e) => e.id === id)) return undefined
  return tidy(
    existing.map((e) => (e.id === id ? { ...fields, id } : e)),
    now,
  )
}

/** Events that haven't ended yet, in bakery time. */
export function upcomingEvents(events: BakeryEvent[], now: Date): BakeryEvent[] {
  const { date, time } = toLocal(now, EVENT_TIME_ZONE)
  return sortEvents(events.filter((e) => e.date > date || (e.date === date && e.endTime > time)))
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// ── Reading and saving ───────────────────────────────────────────────
const TTL_MS = 15_000
let cached: { at: number; value: Promise<BakeryEvent[]> } | undefined

export function clearEventsCache() {
  cached = undefined
}

export function getEvents(store: Store): Promise<BakeryEvent[]> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const value = store.getEvents()
    value.catch(() => (cached = undefined))
    cached = { at: Date.now(), value }
  }
  return cached.value
}

export async function saveEvents(store: Store, events: BakeryEvent[]): Promise<void> {
  await store.putEvents(events)
  cached = { at: Date.now(), value: Promise.resolve(events) }
}
