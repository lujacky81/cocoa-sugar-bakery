import type { Item } from '../lib/catalog.ts'

/** The item's first photo, or a simple placeholder when Square has no image for it. */
export default function ProductImage({ item, className = '' }: { item: Item; className?: string }) {
  const url = item.imageUrls[0]
  if (url) {
    return <img src={url} alt={item.name} loading="lazy" className={`object-cover ${className}`} />
  }
  return (
    <div aria-hidden="true" className={`flex items-center justify-center bg-cream text-center text-lg font-bold text-maroon/70 ${className}`}>
      <span className="px-4">{item.name}</span>
    </div>
  )
}
