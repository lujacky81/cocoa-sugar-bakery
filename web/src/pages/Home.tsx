import { Link } from 'react-router'
import hero from '../assets/landing_page.jpg'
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
      {/* Phone: the image full width, cropped around the character, then the button.
          Desktop: the tall image beside the tagline and button. */}
      <section className="mx-auto flex max-w-5xl flex-col md:flex-row md:items-center md:gap-12 md:px-6 md:py-12">
        <img
          src={hero}
          alt="Cocoa Sugar baker carrying a giant chocolate chip cookie"
          width={1080}
          height={1920}
          fetchPriority="high"
          className="aspect-[5/6] w-full object-cover object-[50%_55%] md:aspect-[4/5] md:w-[26rem] md:shrink-0 md:rounded-2xl md:shadow-lg"
        />
        <div className="flex flex-col items-center gap-6 px-6 py-8 text-center md:items-start md:px-0 md:text-left">
          <h1 className="sr-only">Cocoa Sugar Bakery</h1>
          <p className="hidden max-w-md text-3xl font-bold leading-tight text-maroon md:block">
            Handmade cookies and brownies, for pickup in Coppell and Lake Worth.
          </p>
          <div className="flex w-full flex-col gap-3 md:w-auto md:flex-row">
            <Link
              to="/shop"
              className="w-full rounded-xl bg-accent px-6 py-3 text-center font-semibold text-white transition hover:opacity-90 md:w-auto md:rounded-full md:px-10"
            >
              Order now
            </Link>
            <Link
              to="/events"
              className="w-full rounded-xl border-2 border-maroon px-6 py-[10px] text-center font-semibold text-maroon transition hover:bg-maroon hover:text-cream md:w-auto md:rounded-full md:px-8"
            >
              View Upcoming Events
            </Link>
          </div>
        </div>
      </section>

      {featured.length > 0 && (
        <section className="mx-auto max-w-5xl px-6 pb-16">
          <h2 className="mb-6 text-center text-2xl font-bold text-maroon md:text-left">Featured</h2>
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
