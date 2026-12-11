import { useEffect, useState } from 'react'
import type { Catalog } from '../../../api/src/catalog-types.ts'

export type { Catalog, Category, Item, Location, ModifierList, Variation } from '../../../api/src/catalog-types.ts'

// One request per page load; every component shares it.
let pending: Promise<Catalog> | undefined

function loadCatalog(): Promise<Catalog> {
  pending ??= fetch('/api/catalog').then((res) => {
    if (!res.ok) throw new Error(`Catalog request failed (${res.status})`)
    return res.json() as Promise<Catalog>
  })
  pending.catch(() => (pending = undefined))
  return pending
}

export type CatalogState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; catalog: Catalog }

export function useCatalog(): CatalogState {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  useEffect(() => {
    let active = true
    loadCatalog().then(
      (catalog) => active && setState({ status: 'ready', catalog }),
      (err: Error) => active && setState({ status: 'error', message: err.message }),
    )
    return () => {
      active = false
    }
  }, [])
  return state
}

export function formatPrice(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

export function formatPriceRange(range: { min: number; max: number }): string {
  return range.min === range.max ? formatPrice(range.min) : `${formatPrice(range.min)} - ${formatPrice(range.max)}`
}

/** Short display name for a location, e.g. "Cocoa Sugar Bakery - Coppell" → "Coppell". */
export function shortLocationName(name: string): string {
  const parts = name.split(' - ')
  return parts.length > 1 ? parts[parts.length - 1] : name
}
