import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import LocationPicker from '../components/LocationPicker.tsx'
import { LoadError, Loading } from '../components/Status.tsx'
import { cart, useCart } from '../lib/cart.ts'
import { formatPrice, shortLocationName, useCatalog, type Catalog } from '../lib/catalog.ts'
import { CheckoutFailed, startCheckout } from '../lib/checkout.ts'
import { formatOrderBy, formatSlot, usePickupDates } from '../lib/pickup.ts'
import { usePickupLocation } from '../lib/pickupLocation.ts'

interface ResolvedLine {
  index: number
  name: string
  slug?: string
  detail: string
  unitPrice: number
  quantity: number
  /** Why this line can't be ordered at the chosen location, if it can't. */
  problem?: string
}

function resolveLines(lines: ReturnType<typeof useCart>, catalog: Catalog, locationId: string | null): ResolvedLine[] {
  const locName = shortLocationName(catalog.locations.find((l) => l.id === locationId)?.name ?? '')
  return lines.map((line, index) => {
    const item = catalog.items.find((i) => i.id === line.itemId)
    const variation = item?.variations.find((v) => v.id === line.variationId)
    if (!item || !variation) {
      return { index, name: 'Item no longer available', detail: '', unitPrice: 0, quantity: line.quantity, problem: 'No longer on the menu. Please remove it.' }
    }
    const mods = item.modifierLists.flatMap((l) => l.modifiers).filter((m) => line.modifierIds.includes(m.id))
    const missingMods = mods.length !== line.modifierIds.length
    let problem: string | undefined
    if (missingMods) problem = 'An option you chose is no longer offered. Please remove it and add it again.'
    else if (locationId && !variation.availableAt.includes(locationId)) {
      problem = variation.soldOutAt.includes(locationId) ? `Sold out at ${locName}.` : `Not available at ${locName}.`
    }
    return {
      index,
      name: item.name,
      slug: item.slug,
      detail: [variation.name, ...mods.map((m) => m.name)].join(' · '),
      unitPrice: variation.price + mods.reduce((s, m) => s + m.price, 0),
      quantity: line.quantity,
      problem,
    }
  })
}

export default function Cart() {
  const state = useCatalog()
  const lines = useCart()
  const [savedLocation, setLocationId] = usePickupLocation()
  const [slotKey, setSlotKey] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const catalog = state.status === 'ready' ? state.catalog : undefined
  const locationId = catalog?.locations.find((l) => l.id === savedLocation)?.id ?? null
  const pickup = usePickupDates(locationId, refresh)
  const resolved = useMemo(() => (catalog ? resolveLines(lines, catalog, locationId) : []), [catalog, lines, locationId])

  if (state.status === 'loading') return <Loading />
  if (state.status === 'error') return <LoadError message={state.message} />
  const { locations } = state.catalog
  const location = locations.find((l) => l.id === locationId)

  if (lines.length === 0) {
    return (
      <section className="mx-auto max-w-3xl px-6 py-16 text-center">
        <h1 className="mb-4 text-4xl font-bold tracking-tight text-maroon">Your cart is empty</h1>
        <Link to="/shop" className="rounded-full bg-maroon px-6 py-3 font-semibold text-cream hover:bg-maroon-dark">
          Shop now
        </Link>
      </section>
    )
  }

  const slots = pickup.status === 'ready' ? pickup.data.slots : []
  const timeZone = pickup.status === 'ready' ? pickup.data.timeZone : 'America/Chicago'
  const slot = slots.find((s) => `${s.date} ${s.start}` === slotKey)
  const subtotal = resolved.reduce((s, l) => s + l.unitPrice * l.quantity, 0)
  const problems = resolved.filter((l) => l.problem)

  let blocker = ''
  if (!locationId) blocker = 'Choose a pickup location'
  else if (problems.length) blocker = 'Fix the items marked above'
  else if (!slot) blocker = 'Choose a pickup time'

  async function checkout() {
    if (!locationId || !slot) return
    setBusy(true)
    setError('')
    try {
      await startCheckout({
        locationId,
        slot: { date: slot.date, start: slot.start },
        items: lines.map((l) => ({ variationId: l.variationId, modifierIds: l.modifierIds, quantity: l.quantity })),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn't start checkout.")
      if (err instanceof CheckoutFailed && err.status === 409) {
        setSlotKey(null)
        setRefresh((n) => n + 1) // pickup times or availability changed: reload them
      }
      setBusy(false)
    }
  }

  return (
    <section className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-4xl font-bold tracking-tight text-maroon">Your cart</h1>

      <ul className="mb-8 flex flex-col divide-y divide-maroon/15 rounded-xl bg-cream/60">
        {resolved.map((l) => (
          <li key={l.index} className="flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-48 flex-1">
              {l.slug ? (
                <Link to={`/product/${l.slug}`} className="font-semibold hover:underline">
                  {l.name}
                </Link>
              ) : (
                <span className="font-semibold">{l.name}</span>
              )}
              {l.detail && <p className="text-sm text-maroon/80">{l.detail}</p>}
              {l.problem && <p className="text-sm font-semibold text-maroon-dark">{l.problem}</p>}
            </div>
            <input
              type="number"
              min={1}
              max={99}
              aria-label={`Quantity of ${l.name}`}
              value={l.quantity}
              onChange={(e) => cart.setQuantity(l.index, Number(e.target.value))}
              className="w-16 rounded-md border border-maroon/30 bg-cream px-2 py-1"
            />
            <span className="w-20 text-right">{formatPrice(l.unitPrice * l.quantity)}</span>
            <button type="button" onClick={() => cart.remove(l.index)} className="text-sm underline" aria-label={`Remove ${l.name}`}>
              Remove
            </button>
          </li>
        ))}
      </ul>

      <div className="mb-8 flex flex-col gap-4">
        <h2 className="text-xl font-bold text-maroon">Pickup</h2>
        <LocationPicker
          locations={locations}
          value={locationId}
          onChange={(id) => {
            setLocationId(id)
            setSlotKey(null)
          }}
        />
        {location && (
          <p className="text-sm text-maroon/80">
            {location.addressLines.join(', ')}
          </p>
        )}

        {locationId && (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Pickup time</legend>
            {pickup.status === 'loading' && <p className="text-sm text-maroon/70">Checking pickup times…</p>}
            {pickup.status === 'error' && <p className="text-sm">Couldn't load pickup times. Please refresh the page.</p>}
            {pickup.status === 'ready' && slots.length === 0 && <p className="text-sm">No pickup times are open at this location right now.</p>}
            <div className="flex flex-col gap-2">
              {slots.map((s) => {
                const key = `${s.date} ${s.start}`
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 ${slotKey === key ? 'border-maroon bg-cream' : 'border-maroon/30'}`}
                  >
                    <input type="radio" name="slot" checked={slotKey === key} onChange={() => setSlotKey(key)} className="mt-1 accent-maroon" />
                    <span>
                      <span className="block font-medium">{formatSlot(s, timeZone)}</span>
                      <span className="block text-sm text-maroon/70">Order by {formatOrderBy(s, timeZone)}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        {location?.instructions && (
          <div className="rounded-lg bg-cream/70 px-3 py-2 text-sm">
            <p className="font-semibold">Pickup instructions</p>
            <p className="whitespace-pre-line">{location.instructions}</p>
          </div>
        )}
      </div>

      <div className="flex flex-col items-stretch gap-2 border-t border-maroon/20 pt-6 sm:items-end">
        <p className="text-lg">
          Subtotal: <span className="font-semibold">{formatPrice(subtotal)}</span>
        </p>
        <p className="text-sm text-maroon/70">Final total, including any tax, is shown on Square's secure checkout page.</p>
        {error && (
          <p role="alert" className="font-semibold text-maroon-dark">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={!!blocker || busy}
          onClick={checkout}
          className="rounded-full bg-maroon px-8 py-3 font-semibold text-cream transition hover:bg-maroon-dark disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Starting checkout…' : blocker || 'Checkout with Square'}
        </button>
      </div>
    </section>
  )
}
