import { useEffect, useState } from 'react'
import type { BakeryEvent } from '../../../api/src/events-types.ts'

export type { BakeryEvent, EventFields, ImportResult } from '../../../api/src/events-types.ts'

export type EventsState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; events: BakeryEvent[] }

/** Upcoming events for the public Events page. */
export function useUpcomingEvents(): EventsState {
  const [state, setState] = useState<EventsState>({ status: 'loading' })
  useEffect(() => {
    let active = true
    fetch('/api/events')
      .then((res) => {
        if (!res.ok) throw new Error(`Events request failed (${res.status})`)
        return res.json() as Promise<{ events: BakeryEvent[] }>
      })
      .then(
        (data) => active && setState({ status: 'ready', events: data.events }),
        (err: Error) => active && setState({ status: 'error', message: err.message }),
      )
    return () => {
      active = false
    }
  }, [])
  return state
}

/** "14:30" → "2:30 PM", "09:00" → "9 AM". */
export function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const suffix = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 || 12
  return m ? `${h12}:${String(m).padStart(2, '0')} ${suffix}` : `${h12} ${suffix}`
}

export function formatTimeRange(e: Pick<BakeryEvent, 'startTime' | 'endTime'>): string {
  return `${formatTime(e.startTime)} – ${formatTime(e.endTime)}`
}

/** A "YYYY-MM-DD" date as a Date at noon UTC, so formatting in UTC never shifts the day. */
export function dateOf(date: string): Date {
  return new Date(`${date}T12:00:00Z`)
}

/** "2027-03-06" → "Saturday, March 6". The year is added when it isn't this year. */
export function formatEventDate(date: string, opts: { weekday?: 'long' | 'short'; month?: 'long' | 'short' } = {}): string {
  const d = dateOf(date)
  const sameYear = d.getUTCFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: opts.weekday ?? 'long',
    month: opts.month ?? 'long',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  })
}

export function mapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
}
