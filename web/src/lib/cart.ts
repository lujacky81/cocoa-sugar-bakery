import { useSyncExternalStore } from 'react'

// The cart lives in this browser only (localStorage). It holds catalog IDs, never prices:
// prices always come from the current catalog, and Square prices the final order.

export interface CartLine {
  itemId: string
  variationId: string
  modifierIds: string[]
  quantity: number
}

const KEY = 'cocoa-sugar:cart'
const MAX_QUANTITY = 99
const listeners = new Set<() => void>()
let cache: { raw: string | null; lines: CartLine[] } = { raw: null, lines: [] }

function read(): CartLine[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    // storage unavailable
  }
  if (raw === cache.raw) return cache.lines
  let lines: CartLine[] = []
  try {
    const parsed = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) {
      lines = parsed.filter(
        (l): l is CartLine =>
          typeof l?.itemId === 'string' && typeof l?.variationId === 'string' && Array.isArray(l?.modifierIds) && Number.isInteger(l?.quantity) && l.quantity > 0,
      )
    }
  } catch {
    lines = []
  }
  cache = { raw, lines }
  return lines
}

function write(lines: CartLine[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(lines))
  } catch {
    // storage unavailable: the cart lasts for this page only
    cache = { raw: JSON.stringify(lines), lines }
  }
  listeners.forEach((l) => l())
}

// Keep tabs in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => e.key === KEY && listeners.forEach((l) => l()))
}

const sameChoice = (a: CartLine, b: Omit<CartLine, 'quantity'>) =>
  a.variationId === b.variationId && a.modifierIds.length === b.modifierIds.length && a.modifierIds.every((m) => b.modifierIds.includes(m))

export const cart = {
  add(line: CartLine) {
    const lines = read().map((l) => ({ ...l }))
    const modifierIds = [...line.modifierIds].sort()
    const existing = lines.find((l) => sameChoice(l, { ...line, modifierIds }))
    if (existing) existing.quantity = Math.min(MAX_QUANTITY, existing.quantity + line.quantity)
    else lines.push({ ...line, modifierIds, quantity: Math.min(MAX_QUANTITY, line.quantity) })
    write(lines)
  },
  setQuantity(index: number, quantity: number) {
    const lines = read().map((l) => ({ ...l }))
    if (!lines[index]) return
    lines[index].quantity = Math.min(MAX_QUANTITY, Math.max(1, Math.floor(quantity) || 1))
    write(lines)
  },
  remove(index: number) {
    write(read().filter((_, i) => i !== index))
  },
  clear() {
    write([])
  },
}

export function useCart(): CartLine[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    read,
    () => [],
  )
}
