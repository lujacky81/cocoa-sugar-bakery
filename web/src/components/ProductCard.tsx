import { Link } from 'react-router'
import { formatPriceRange, type Item } from '../lib/catalog.ts'
import ProductImage from './ProductImage.tsx'

export default function ProductCard({ item }: { item: Item }) {
  return (
    <Link to={`/product/${item.slug}`} className="group flex flex-col gap-2">
      <ProductImage item={item} className="aspect-square w-full rounded-xl transition group-hover:opacity-90" />
      <span className="font-semibold group-hover:underline">{item.name}</span>
      <span className="text-sm text-olive-muted">{formatPriceRange(item.priceRange)}</span>
    </Link>
  )
}
