// Admin settings shapes shared by the API and the web app (type-only).

export interface PickupWindow {
  /** 0 = Sunday … 6 = Saturday */
  weekday: number
  /** "HH:MM", 24-hour, in the location's time zone */
  start: string
  end: string
}

export interface LocationSettings {
  squareLocationId: string
  enabled: boolean
  windows: PickupWindow[]
  /** Order at least this many calendar days before pickup… */
  leadDays: number
  /** …by this time ("HH:MM") on that day. */
  cutoffTime: string
  /** Pickup can be scheduled up to this many days ahead (the last day counts). */
  maxDaysAhead: number
  /** "YYYY-MM-DD" dates with no pickup. */
  closedDates: string[]
  instructions: string
  timeZone: string
}

export interface Settings {
  /** Pickup locations, in display order. */
  locations: LocationSettings[]
  /** Square item IDs shown on the home page, in order. */
  featuredItemIds: string[]
}

export interface StoredSettings extends Settings {
  /** Increases on every save; used to stop two admins overwriting each other. 0 = never saved. */
  version: number
  updatedAt: string | null
}
