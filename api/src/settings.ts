import { z } from 'zod'
import type { LocationSettings, Settings, StoredSettings } from './settings-types.ts'
import type { Store } from './store.ts'

export type * from './settings-types.ts'

// ── Validation ───────────────────────────────────────────────────────
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)')
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Not a real date')

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const windowSchema = z
  .object({ weekday: z.int().min(0).max(6), start: time, end: time })
  .refine((w) => w.end > w.start, { message: 'End time must be after start time', path: ['end'] })

const locationSchema = z.object({
  squareLocationId: z.string().min(1).max(64),
  enabled: z.boolean(),
  windows: z.array(windowSchema).max(21),
  leadDays: z.int().min(0).max(60),
  cutoffTime: time,
  maxDaysAhead: z.int().min(0).max(180),
  closedDates: z.array(date).max(366),
  instructions: z.string().max(2000),
  timeZone: z.string().refine(isTimeZone, 'Unknown time zone'),
})

export const settingsSchema = z
  .object({
    locations: z.array(locationSchema).max(20),
    featuredItemIds: z.array(z.string().min(1).max(64)).max(12),
  })
  .refine((s) => new Set(s.locations.map((l) => l.squareLocationId)).size === s.locations.length, {
    message: 'A location is listed twice',
    path: ['locations'],
  })

// ── Defaults (used until the settings are first saved) ───────────────
const COPPELL: Omit<LocationSettings, 'squareLocationId'> = {
  enabled: true,
  windows: [{ weekday: 6, start: '12:00', end: '13:00' }],
  leadDays: 2,
  cutoffTime: '23:59',
  maxDaysAhead: 14,
  closedDates: [],
  instructions:
    'Upon arrival park anywhere on the street and text/call 469-844-8113 with the following info:\nName on the order\nColor of your car\nBrand of your car\n\nWe will bring your order to you!',
  timeZone: 'America/Chicago',
}

const LAKE_WORTH: Omit<LocationSettings, 'squareLocationId'> = {
  enabled: true,
  windows: [{ weekday: 0, start: '14:00', end: '15:00' }],
  leadDays: 3,
  cutoffTime: '23:59',
  maxDaysAhead: 15,
  closedDates: [],
  instructions:
    'Upon arrival find Suite 207, you may have to walk up some stairs depending on where you are parked. Feel free to text/call us at 469-844-8113.',
  timeZone: 'America/Chicago',
}

/** Settings for a location that hasn't been set up yet (off until an admin turns it on). */
export function newLocationSettings(squareLocationId: string, timeZone = 'America/Chicago'): LocationSettings {
  return { ...COPPELL, squareLocationId, enabled: false, instructions: '', timeZone }
}

/** Current pickup settings (section 3 of PLAN.md) for the location IDs given, in order: Coppell, Lake Worth. */
export function defaultSettings(initialLocationIds: string[]): StoredSettings {
  const templates = [COPPELL, LAKE_WORTH]
  return {
    locations: initialLocationIds.map((id, i) => ({ ...(templates[i] ?? newLocationSettings(id)), squareLocationId: id })),
    featuredItemIds: [],
    version: 0,
    updatedAt: null,
  }
}

// ── Reading and saving ───────────────────────────────────────────────
const TTL_MS = 15_000
let cached: { at: number; value: Promise<StoredSettings> } | undefined

export function clearSettingsCache() {
  cached = undefined
}

export function getSettings(store: Store, initialLocationIds: string[]): Promise<StoredSettings> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const value = store.getSettings().then((s) => s ?? defaultSettings(initialLocationIds))
    value.catch(() => (cached = undefined))
    cached = { at: Date.now(), value }
  }
  return cached.value
}

export class VersionConflictError extends Error {}

/** Save new settings. Fails with VersionConflictError if someone else saved since `expectedVersion`. */
export async function saveSettings(store: Store, settings: Settings, expectedVersion: number): Promise<StoredSettings> {
  const next: StoredSettings = { ...settings, version: expectedVersion + 1, updatedAt: new Date().toISOString() }
  const ok = await store.putSettings(next, expectedVersion)
  if (!ok) throw new VersionConflictError('Settings were changed by someone else')
  cached = { at: Date.now(), value: Promise.resolve(next) }
  return next
}
