import { Link } from 'react-router'
import ProductCard from '../components/ProductCard.tsx'
import { useCatalog } from '../lib/catalog.ts'

export default function Home() {
  const state = useCatalog()
  // Featured items are chosen in the admin page; if none are chosen, show the first few.
  const featured = (() => {
    if (state.status !== 'ready') return []
    const { items, featuredItemIds } = state.catalog
    const chosen = featuredItemIds.map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined)
    return chosen.length ? chosen : items.slice(0, 4)
  })()

  return (
    <>
      <section className="mx-auto flex max-w-5xl flex-col items-center gap-6 px-6 py-20 text-center">
        <h1 className="text-5xl font-bold tracking-tight text-maroon">Cocoa Sugar Bakery</h1>
        <p className="max-w-md text-lg text-olive-muted">
          Handmade cookies and brownies, for pickup in Coppell and Lake Worth.
        </p>
        <Link
          to="/shop"
          className="rounded-full bg-accent px-6 py-3 font-semibold text-white transition hover:opacity-90"
        >
          Order now
        </Link>
      </section>

      {featured.length > 0 && (
        <section className="mx-auto max-w-5xl px-6 pb-16">
          <h2 className="mb-6 text-2xl font-bold text-maroon">Featured</h2>
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            {featured.map((item) => (
              <ProductCard key={item.id} item={item} />
            ))}
          </div>
        </section>
      )}
    </>
  )
}
