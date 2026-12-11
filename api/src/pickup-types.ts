// Pickup slot shape shared by the API and the web app (type-only).

export interface PickupSlot {
  /** Pickup date in the location's time zone, "YYYY-MM-DD". */
  date: string
  /** 0 = Sunday … 6 = Saturday */
  weekday: number
  /** Window start and end, "HH:MM" in the location's time zone. */
  start: string
  end: string
  /** Window start as a UTC instant (what Square's pickup_at needs). */
  pickupAt: string
  /** Window length in minutes (Square's pickup_window_duration). */
  durationMinutes: number
  /** Last moment to order for this slot, as a UTC instant. */
  orderBy: string
}
