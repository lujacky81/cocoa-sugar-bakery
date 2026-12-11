import { useState } from 'react'
import { dateOf, formatEventDate, formatTimeRange, mapsUrl, useUpcomingEvents, type BakeryEvent } from '../lib/events.ts'

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** "YYYY-MM" for a "YYYY-MM-DD" date. */
const monthOf = (date: string) => date.slice(0, 7)

function shiftMonth(month: string, by: number): string {
  const d = dateOf(`${month}-01`)
  d.setUTCMonth(d.getUTCMonth() + by, 1)
  return d.toISOString().slice(0, 7)
}

/** The days of a month as "YYYY-MM-DD", with nulls before the 1st so it starts on the right weekday. */
function monthGrid(month: string): (string | null)[] {
  const first = dateOf(`${month}-01`)
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return [
    ...Array<null>(first.getUTCDay()).fill(null),
    ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ]
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })

export default function Events() {
  const state = useUpcomingEvents()
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <title>Upcoming Events · Cocoa Sugar Bakery</title>
      <meta name="description" content="Find Cocoa Sugar Bakery at upcoming vendor markets: dates, times, locations and what we'll have." />
      <h1 className="mb-2 text-3xl font-bold text-maroon">Upcoming Events</h1>
      <p className="mb-8 text-olive-muted">Come see us at these vendor markets.</p>
      {state.status === 'loading' && <p className="text-olive-muted">Loading events…</p>}
      {state.status === 'error' && <p role="alert">We couldn't load the events right now. Please try again in a moment.</p>}
      {state.status === 'ready' &&
        (state.events.length === 0 ? (
          <p className="rounded-xl bg-cream/70 p-6 text-center">
            No events scheduled right now. Follow us on{' '}
            <a href="https://www.instagram.com/cocoasugarbakery" target="_blank" rel="noopener noreferrer" className="font-semibold underline">
              Instagram
            </a>{' '}
            to hear about the next one.
          </p>
        ) : (
          <EventsView events={state.events} />
        ))}
    </section>
  )
}

function EventsView({ events }: { events: BakeryEvent[] }) {
  const eventDays = new Set(events.map((e) => e.date))
  const firstMonth = monthOf(events[0].date)
  const lastMonth = monthOf(events[events.length - 1].date)
  const [month, setMonth] = useState(firstMonth)
  const [selected, setSelected] = useState<string | null>(null)

  function pick(date: string) {
    setSelected(date)
    document.getElementById(`event-${date}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const now = today()
  const monthLabel = dateOf(`${month}-01`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })
  const navButton = 'flex h-9 w-9 items-center justify-center rounded-full text-lg hover:bg-maroon/10 disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <div className="flex flex-col gap-8 md:flex-row md:items-start">
      {/* Calendar */}
      <div className="w-full shrink-0 rounded-2xl bg-cream p-4 shadow-sm md:sticky md:top-6 md:w-80">
        <div className="mb-3 flex items-center justify-between">
          <button type="button" className={navButton} onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= firstMonth} aria-label="Previous month">
            ‹
          </button>
          <h2 className="font-bold" aria-live="polite">
            {monthLabel}
          </h2>
          <button type="button" className={navButton} onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= lastMonth} aria-label="Next month">
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-sm">
          {WEEKDAYS.map((d, i) => (
            <div key={i} className="pb-1 text-xs font-semibold text-olive-muted" aria-hidden>
              {d}
            </div>
          ))}
          {monthGrid(month).map((date, i) => {
            if (!date) return <div key={`blank-${i}`} />
            const day = Number(date.slice(8))
            if (!eventDays.has(date)) {
              return (
                <div key={date} className={`flex aspect-square items-center justify-center ${date < now ? 'text-maroon/35' : ''}`}>
                  {day}
                </div>
              )
            }
            const names = events.filter((e) => e.date === date).map((e) => e.name)
            return (
              <button
                key={date}
                type="button"
                onClick={() => pick(date)}
                aria-label={`${formatEventDate(date)}: ${names.join(', ')}`}
                className={`flex aspect-square items-center justify-center rounded-full font-bold transition ${
                  selected === date ? 'bg-maroon text-cream' : 'bg-accent text-white hover:opacity-85'
                }`}
              >
                {day}
              </button>
            )
          })}
        </div>
        <p className="mt-3 flex items-center gap-2 text-xs text-olive-muted">
          <span className="inline-block h-3 w-3 rounded-full bg-accent" aria-hidden /> Event day. Tap one to see it.
        </p>
      </div>

      {/* List */}
      <ol className="flex flex-1 flex-col gap-4">
        {events.map((e, i) => {
          const firstOfDay = i === 0 || events[i - 1].date !== e.date
          const d = dateOf(e.date)
          return (
            <li
              key={e.id}
              id={firstOfDay ? `event-${e.date}` : undefined}
              className={`flex gap-4 rounded-2xl bg-cream p-4 shadow-sm transition sm:p-5 ${selected === e.date ? 'ring-2 ring-maroon' : ''}`}
            >
              <div className="flex w-14 shrink-0 flex-col items-center self-start rounded-xl bg-maroon py-2 text-cream" aria-hidden>
                <span className="text-xs font-semibold uppercase">{d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short' })}</span>
                <span className="text-2xl font-bold leading-none">{d.getUTCDate()}</span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="text-lg font-bold leading-snug">{e.name}</h2>
                <p className="text-sm font-medium">
                  {formatEventDate(e.date)}
                  <br />
                  {formatTimeRange(e)}
                </p>
                <a href={mapsUrl(e.address)} target="_blank" rel="noopener noreferrer" className="text-sm text-olive-muted underline decoration-olive-muted/50 hover:text-maroon">
                  {e.address}
                </a>
                {e.items.length > 0 && (
                  <div className="mt-2">
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-olive-muted">Available at this event</h3>
                    <ul className="flex flex-wrap gap-1.5">
                      {e.items.map((item, j) => (
                        <li key={`${j}-${item}`} className="rounded-full border border-maroon/25 px-2.5 py-0.5 text-sm">
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
