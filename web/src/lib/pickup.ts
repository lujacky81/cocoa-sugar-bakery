import { useEffect, useState } from 'react'
import type { PickupSlot } from '../../../api/src/pickup-types.ts'

export type { PickupSlot } from '../../../api/src/pickup-types.ts'

export interface PickupDates {
  locationId: string
  timeZone: string
  slots: PickupSlot[]
}

export type PickupState = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: PickupDates }

/** Pickup slots on offer at a location right now (worked out by the API in the location's time zone). */
export function usePickupDates(locationId: string | null, refresh = 0): PickupState {
  const [state, setState] = useState<PickupState>({ status: 'idle' })
  useEffect(() => {
    if (!locationId) {
      setState({ status: 'idle' })
      return
    }
    let active = true
    setState({ status: 'loading' })
    fetch(`/api/pickup-dates?location=${encodeURIComponent(locationId)}`)
      .then((res) => (res.ok ? (res.json() as Promise<PickupDates>) : Promise.reject(new Error(String(res.status)))))
      .then(
        (data) => active && setState({ status: 'ready', data }),
        () => active && setState({ status: 'error' }),
      )
    return () => {
      active = false
    }
  }, [locationId, refresh])
  return state
}

/** "Saturday, Dec 19, 12:00 – 1:00 PM" in the location's time zone. */
export function formatSlot(slot: PickupSlot, timeZone: string): string {
  const start = new Date(slot.pickupAt)
  const end = new Date(start.getTime() + slot.durationMinutes * 60_000)
  const day = start.toLocaleDateString('en-US', { timeZone, weekday: 'long', month: 'short', day: 'numeric' })
  const time = (d: Date) => d.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })
  return `${day}, ${time(start)} – ${time(end)}`
}

/** "Thu, Dec 17 at 11:59 PM" */
export function formatOrderBy(slot: PickupSlot, timeZone: string): string {
  const d = new Date(slot.orderBy)
  return `${d.toLocaleDateString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' })} at ${d.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })}`
}
