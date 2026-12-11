import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import LocationPicker from '../components/LocationPicker.tsx'
import NextPickup from '../components/NextPickup.tsx'
import ProductImage from '../components/ProductImage.tsx'
import { LoadError, Loading } from '../components/Status.tsx'
import { formatPrice, formatPriceRange, shortLocationName, useCatalog, type Item, type Location, type ModifierList } from '../lib/catalog.ts'
import { cart } from '../lib/cart.ts'
import { usePickupLocation } from '../lib/pickupLocation.ts'
import NotFound from './NotFound.tsx'

export default function Product() {
  const { slug } = useParams()
  const state = useCatalog()
  if (state.status === 'loading') return <Loading />
  if (state.status === 'error') return <LoadError message={state.message} />
  const item = state.catalog.items.find((i) => i.slug === slug)
  if (!item) return <NotFound />
  // key resets the selections when moving between products
  return <ProductDetail key={item.id} item={item} locations={state.catalog.locations} />
}

function modifierHint(list: ModifierList): string {
  const { minSelected: min, maxSelected: max } = list
  if (min > 0 && min === max) return `Choose ${min}`
  if (min > 0 && max > 0) return `Choose ${min} to ${max}`
  if (min > 0) return `Choose at least ${min}`
  if (max > 0) return `Optional, up to ${max}`
  return 'Optional'
}

function ProductDetail({ item, locations }: { item: Item; locations: Location[] }) {
  const [savedLocation, setLocationId] = usePickupLocation()
  const sellingLocations = locations.filter((l) => item.soldAt.includes(l.id))
  const locationId = sellingLocations.find((l) => l.id === savedLocation)?.id ?? null

  const [variationId, setVariationId] = useState<string | null>(item.variations.length === 1 ? item.variations[0].id : null)
  const [modifiers, setModifiers] = useState<Record<string, string[]>>({})
  const [quantity, setQuantity] = useState(1)
  const [added, setAdded] = useState(false)
  const navigate = useNavigate()

  const variation = item.variations.find((v) => v.id === variationId)
  const variationAvailable = !!variation && !!locationId && variation.availableAt.includes(locationId)

  const toggleModifier = (list: ModifierList, modifierId: string) => {
    setModifiers((prev) => {
      const current = prev[list.id] ?? []
      if (current.includes(modifierId)) return { ...prev, [list.id]: current.filter((m) => m !== modifierId) }
      if (list.maxSelected === 1) return { ...prev, [list.id]: [modifierId] }
      if (list.maxSelected > 0 && current.length >= list.maxSelected) return prev
      return { ...prev, [list.id]: [...current, modifierId] }
    })
  }

  const unmetLists = item.modifierLists.filter((l) => (modifiers[l.id]?.length ?? 0) < l.minSelected)
  const modifierTotal = item.modifierLists.reduce(
    (sum, l) => sum + l.modifiers.filter((m) => modifiers[l.id]?.includes(m.id)).reduce((s, m) => s + m.price, 0),
    0,
  )
  const unitPrice = variation ? variation.price + modifierTotal : undefined

  let blocker = ''
  if (sellingLocations.length === 0) blocker = 'Not available for pickup right now'
  else if (!locationId) blocker = 'Choose a pickup location'
  else if (!variation) blocker = 'Choose a size'
  else if (!variationAvailable) blocker = `Sold out at ${shortLocationName(locations.find((l) => l.id === locationId)!.name)}`
  else if (unmetLists.length) blocker = `Choose ${unmetLists[0].name.toLowerCase()}`

  return (
    <section className="mx-auto grid max-w-5xl gap-10 px-6 py-10 md:grid-cols-2">
      <div>
        <Link to="/shop" className="mb-4 inline-block text-sm hover:underline">
          ← Back to shop
        </Link>
        <ProductImage item={item} className="aspect-square w-full rounded-2xl" />
      </div>

      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-maroon">{item.name}</h1>
          <p className="mt-2 text-lg font-semibold">
            {unitPrice !== undefined ? formatPrice(unitPrice) : formatPriceRange(item.priceRange)}
          </p>
          {item.description && <p className="mt-3 whitespace-pre-line text-maroon/90">{item.description}</p>}
        </div>

        {sellingLocations.length < locations.length && (
          <p className="rounded-lg bg-cream/70 px-3 py-2 text-sm">
            Only available for pickup at {sellingLocations.map((l) => shortLocationName(l.name)).join(' and ') || 'no locations right now'}.
          </p>
        )}

        <LocationPicker locations={sellingLocations} value={locationId} onChange={setLocationId} />
        <NextPickup locationId={locationId} />

        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Size</legend>
          <div className="flex flex-wrap gap-2">
            {item.variations.map((v) => {
              const soldOut = !!locationId && !v.availableAt.includes(locationId)
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={variationId === v.id}
                  onClick={() => setVariationId(v.id)}
                  className={`rounded-lg border px-4 py-2 text-left transition ${
                    variationId === v.id ? 'border-maroon bg-maroon text-cream' : 'border-maroon/40 hover:border-maroon'
                  } ${soldOut ? 'opacity-50' : ''}`}
                >
                  <span className="block font-medium">{v.name}</span>
                  <span className="block text-sm">{soldOut ? 'Sold out' : formatPrice(v.price)}</span>
                </button>
              )
            })}
          </div>
        </fieldset>

        {item.modifierLists.map((list) => (
          <fieldset key={list.id}>
            <legend className="mb-2 text-sm font-semibold">
              {list.name} <span className="font-normal text-maroon/70">({modifierHint(list)})</span>
            </legend>
            <div className="flex flex-col gap-1">
              {list.modifiers.map((m) => (
                <label key={m.id} className="flex cursor-pointer items-center gap-2">
                  <input
                    type={list.maxSelected === 1 ? 'radio' : 'checkbox'}
                    name={list.id}
                    checked={modifiers[list.id]?.includes(m.id) ?? false}
                    onChange={() => toggleModifier(list, m.id)}
                    onClick={(e) => {
                      // Let a selected radio be cleared again when the list is optional.
                      if (list.maxSelected === 1 && list.minSelected === 0 && modifiers[list.id]?.includes(m.id)) {
                        e.preventDefault()
                        toggleModifier(list, m.id)
                      }
                    }}
                    className="accent-maroon"
                  />
                  <span>{m.name}</span>
                  {m.price > 0 && <span className="text-sm text-maroon/70">+{formatPrice(m.price)}</span>}
                </label>
              ))}
            </div>
          </fieldset>
        ))}

        <div className="flex items-center gap-3">
          <label htmlFor="qty" className="text-sm font-semibold">
            Quantity
          </label>
          <input
            id="qty"
            type="number"
            min={1}
            max={99}
            value={quantity}
            onChange={(e) => setQuantity(Math.min(99, Math.max(1, Math.floor(Number(e.target.value)) || 1)))}
            className="w-20 rounded-lg border border-maroon/30 bg-cream px-3 py-2"
          />
        </div>

        <button
          type="button"
          disabled={!!blocker}
          onClick={() => {
            cart.add({ itemId: item.id, variationId: variation!.id, modifierIds: Object.values(modifiers).flat(), quantity })
            setAdded(true)
          }}
          className="rounded-full bg-maroon px-6 py-3 font-semibold text-cream transition hover:bg-maroon-dark disabled:cursor-not-allowed disabled:opacity-50"
        >
          {blocker || `Add to cart · ${formatPrice((unitPrice ?? 0) * quantity)}`}
        </button>
        {added && (
          <div role="status" className="flex flex-wrap items-center gap-3 text-sm">
            <span>Added to your cart.</span>
            <button type="button" onClick={() => navigate('/cart')} className="font-semibold underline">
              View cart
            </button>
            <Link to="/shop" className="underline">
              Keep shopping
            </Link>
          </div>
        )}
      </div>
    </section>
  )
}
