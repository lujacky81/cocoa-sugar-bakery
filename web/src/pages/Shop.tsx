import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import LocationPicker from '../components/LocationPicker.tsx'
import ProductCard from '../components/ProductCard.tsx'
import { LoadError, Loading } from '../components/Status.tsx'
import { useCatalog, type Item } from '../lib/catalog.ts'
import { usePickupLocation } from '../lib/pickupLocation.ts'

const SORTS = {
  featured: { label: 'Featured', compare: () => 0 },
  'price-asc': { label: 'Price: low to high', compare: (a: Item, b: Item) => a.priceRange.min - b.priceRange.min },
  'price-desc': { label: 'Price: high to low', compare: (a: Item, b: Item) => b.priceRange.min - a.priceRange.min },
  'name-asc': { label: 'Name: A to Z', compare: (a: Item, b: Item) => a.name.localeCompare(b.name) },
  'name-desc': { label: 'Name: Z to A', compare: (a: Item, b: Item) => b.name.localeCompare(a.name) },
} as const
type SortKey = keyof typeof SORTS

export default function Shop() {
  const state = useCatalog()
  const [params, setParams] = useSearchParams()
  const [locationId, setLocationId] = usePickupLocation()

  // Filters live in the URL so they survive refresh and can be shared.
  const category = params.get('category') ?? ''
  const query = params.get('q') ?? ''
  const sort: SortKey = (params.get('sort') as SortKey) in SORTS ? (params.get('sort') as SortKey) : 'featured'
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const catalog = state.status === 'ready' ? state.catalog : undefined
  const activeLocation = catalog?.locations.find((l) => l.id === locationId)?.id

  const items = useMemo(() => {
    if (!catalog) return []
    const q = query.trim().toLowerCase()
    return catalog.items
      .filter((i) => !activeLocation || i.soldAt.includes(activeLocation))
      .filter((i) => !category || i.categoryIds.includes(category))
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q))
      .toSorted(SORTS[sort].compare)
  }, [catalog, activeLocation, category, query, sort])

  if (state.status === 'loading') return <Loading />
  if (state.status === 'error') return <LoadError message={state.message} />
  const { categories, locations } = state.catalog

  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="mb-6 text-4xl font-bold tracking-tight text-maroon">Shop</h1>

      <div className="mb-6 flex flex-col gap-4">
        <LocationPicker locations={locations} value={activeLocation ?? null} onChange={setLocationId} />

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={query}
            onChange={(e) => update('q', e.target.value)}
            placeholder="Search"
            aria-label="Search products"
            className="min-w-48 flex-1 rounded-lg border border-maroon/30 bg-cream px-3 py-2 placeholder:text-maroon/50 focus:border-maroon focus:outline-none"
          />
          <select
            value={sort}
            onChange={(e) => update('sort', e.target.value === 'featured' ? '' : e.target.value)}
            aria-label="Sort products"
            className="rounded-lg border border-maroon/30 bg-cream px-3 py-2"
          >
            {Object.entries(SORTS).map(([key, s]) => (
              <option key={key} value={key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Categories">
          {[{ id: '', name: 'All' }, ...categories].map((c) => (
            <button
              key={c.id || 'all'}
              type="button"
              aria-pressed={category === c.id}
              onClick={() => update('category', c.id)}
              className={`rounded-full px-3 py-1 text-sm transition ${
                category === c.id ? 'bg-maroon text-cream' : 'bg-cream/60 hover:bg-cream'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 ? (
        <p className="py-16 text-center text-olive-muted">No products match.</p>
      ) : (
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item) => (
            <ProductCard key={item.id} item={item} />
          ))}
        </div>
      )}
    </section>
  )
}
