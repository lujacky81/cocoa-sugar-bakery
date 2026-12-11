import { formatOrderBy, formatSlot, usePickupDates } from '../lib/pickup.ts'

/** The earliest pickup a customer can still get at the chosen location. */
export default function NextPickup({ locationId }: { locationId: string | null }) {
  const state = usePickupDates(locationId)
  if (state.status === 'idle') return null
  if (state.status === 'loading') return <p className="text-sm text-maroon/70">Checking pickup dates…</p>
  if (state.status === 'error') return <p className="text-sm text-maroon/70">Couldn't load pickup dates.</p>
  const { slots, timeZone } = state.data
  if (slots.length === 0) {
    return <p className="rounded-lg bg-cream/70 px-3 py-2 text-sm">No pickup dates are open at this location right now.</p>
  }
  const [next] = slots
  return (
    <p className="rounded-lg bg-cream/70 px-3 py-2 text-sm">
      <span className="font-semibold">Next pickup:</span> {formatSlot(next, timeZone)}
      <br />
      <span className="text-maroon/80">Order by {formatOrderBy(next, timeZone)}</span>
      {slots.length > 1 && <span className="text-maroon/80"> · {slots.length - 1} more date{slots.length > 2 ? 's' : ''} available</span>}
    </p>
  )
}
