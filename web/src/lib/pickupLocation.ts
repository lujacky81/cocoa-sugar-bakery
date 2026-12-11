import { useCallback, useSyncExternalStore } from 'react'

// The customer's chosen pickup location, remembered across pages and visits.
const KEY = 'cocoa-sugar:pickup-location'
const listeners = new Set<() => void>()

function read(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function usePickupLocation(): [string | null, (id: string) => void] {
  const value = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    read,
    () => null,
  )
  const set = useCallback((id: string) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      // Storage unavailable (private mode): the choice lasts for this page only.
    }
    listeners.forEach((l) => l())
  }, [])
  return [value, set]
}
