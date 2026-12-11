import { useEffect, useState, type FormEvent } from 'react'
import { adminApi, ApiError } from '../lib/admin.ts'
import { formatEventDate, formatTimeRange, type BakeryEvent, type EventFields } from '../lib/events.ts'

const smallButton = 'rounded-md border border-maroon/40 px-2 py-1 text-sm hover:border-maroon disabled:opacity-40'
const input = 'rounded-md border border-maroon/30 bg-cream px-2 py-1'

const EXAMPLE = `[
  {
    "name": "Coppell Farmers Market",
    "date": "2027-03-06",
    "startTime": "08:00",
    "endTime": "12:00",
    "address": "768 W Main St, Coppell, TX 75019",
    "items": ["Chocolate Chip Cookies", "Fudge Brownies"]
  }
]`

type Issues = { path: string; message: string }[]
type Status = { kind: 'error' | 'ok'; text: string; issues?: Issues } | null

const FIELD_LABELS: Record<string, string> = {
  name: 'Event name',
  date: 'Date',
  startTime: 'Start time',
  endTime: 'End time',
  address: 'Address',
  items: 'Items',
}
const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f

/** "0.startTime" → "Event 1, Start time" */
function describeIssue(path: string): string {
  const [i, field, ...rest] = path.split('.')
  if (i === '' || !/^\d+$/.test(i)) return path || 'JSON'
  return [`Event ${Number(i) + 1}`, field && fieldLabel(field), ...rest].filter(Boolean).join(', ')
}

function StatusLine({ status, describe = describeIssue }: { status: Status; describe?: (path: string) => string }) {
  if (!status) return null
  return (
    <div role={status.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${status.kind === 'error' ? 'font-semibold text-maroon-dark' : ''}`}>
      {status.text}
      {status.issues?.map((iss) => (
        <div key={iss.path + iss.message}>
          {describe(iss.path)}: {iss.message}
        </div>
      ))}
    </div>
  )
}

/** Events import, list and editing. Changes here save right away; they aren't part of "Save changes". */
export default function EventsAdmin({ onSignedOut }: { onSignedOut: () => void }) {
  const [events, setEvents] = useState<BakeryEvent[] | null>(null)
  const [json, setJson] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const [editing, setEditing] = useState<string | null>(null)

  const fail = (err: unknown, set: (s: Status) => void = setStatus) => {
    if (err instanceof ApiError && err.status === 401) return onSignedOut()
    set({ kind: 'error', text: err instanceof Error ? err.message : 'Something went wrong', issues: err instanceof ApiError ? err.issues : [] })
  }

  useEffect(() => {
    adminApi.events().then((d) => setEvents(d.events), fail)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function importEvents() {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch (err) {
      return setStatus({ kind: 'error', text: `That isn't valid JSON: ${err instanceof Error ? err.message : ''}` })
    }
    setBusy(true)
    setStatus(null)
    try {
      const res = await adminApi.importEvents(parsed)
      setEvents(res.events)
      setJson('')
      const plural = (n: number) => (n === 1 ? 'event' : 'events')
      const skipped = res.skipped ? ` Skipped ${res.skipped} already on the calendar (same name, date and start time).` : ''
      setStatus({ kind: 'ok', text: `Added ${res.added} ${plural(res.added)}.${skipped} The Events page shows changes within about a minute.` })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function remove(e: BakeryEvent) {
    if (!window.confirm(`Delete "${e.name}" on ${formatEventDate(e.date)}?`)) return
    setBusy(true)
    setStatus(null)
    try {
      setEvents((await adminApi.deleteEvent(e.id)).events)
      if (editing === e.id) setEditing(null)
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const upcoming = events?.filter((e) => e.date >= today) ?? []
  const past = events?.filter((e) => e.date < today).reverse() ?? []

  const row = (e: BakeryEvent) =>
    editing === e.id ? (
      <li key={e.id} className="rounded-md bg-cream/60 p-3">
        <EditForm
          event={e}
          onCancel={() => setEditing(null)}
          onSaved={(next) => {
            setEvents(next)
            setEditing(null)
            setStatus({ kind: 'ok', text: `Saved "${next.find((x) => x.id === e.id)?.name ?? e.name}". The Events page shows changes within about a minute.` })
          }}
          onError={fail}
        />
      </li>
    ) : (
      <li key={e.id} className="flex items-start gap-3 rounded-md bg-cream/60 p-3">
        <div className="flex-1 text-sm">
          <div className="font-semibold">{e.name}</div>
          <div>
            {formatEventDate(e.date, { weekday: 'short', month: 'short' })} · {formatTimeRange(e)}
          </div>
          <div className="text-olive-muted">{e.address}</div>
          {e.items.length > 0 && <div className="text-olive-muted">Items: {e.items.join(', ')}</div>}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            className={smallButton}
            disabled={busy}
            onClick={() => {
              setEditing(e.id)
              setStatus(null)
            }}
          >
            Edit
          </button>
          <button type="button" className={smallButton} disabled={busy} onClick={() => remove(e)}>
            Delete
          </button>
        </div>
      </li>
    )

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-bold text-maroon">Events</h2>
      <p className="text-sm text-olive-muted">
        Paste the JSON exported from the planning tool to add events. Events already on the calendar (same name, date and start time) are skipped, so
        pasting the same export twice is safe. To change or remove an event, use Edit or Delete below. Changes here save right away. Events more than 60
        days past are removed automatically.
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">JSON format</summary>
        <pre className="mt-2 overflow-x-auto rounded-md bg-cream p-3 text-xs">{EXAMPLE}</pre>
        <p className="mt-2 text-olive-muted">
          A list like this, or <code>{'{ "events": [ … ] }'}</code>. Times can be <code>14:00</code> or <code>2:00 PM</code>; dates can be{' '}
          <code>2027-03-06</code> or <code>3/6/2027</code>. <code>items</code> can be names or objects with a <code>name</code>.
        </p>
      </details>
      <textarea
        value={json}
        onChange={(e) => {
          setJson(e.target.value)
          setStatus(null)
        }}
        rows={8}
        spellCheck={false}
        placeholder="Paste events JSON here"
        aria-label="Events JSON"
        className={`${input} font-mono text-xs`}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={importEvents} disabled={busy || !json.trim()} className="rounded-full bg-maroon px-6 py-2 font-semibold text-cream disabled:opacity-50">
          {busy ? 'Working…' : 'Import events'}
        </button>
        <StatusLine status={status} />
      </div>

      {events === null ? (
        <p className="text-sm text-olive-muted">Loading events…</p>
      ) : (
        <>
          <h3 className="font-semibold">Upcoming ({upcoming.length})</h3>
          {upcoming.length ? <ul className="flex flex-col gap-2">{upcoming.map(row)}</ul> : <p className="text-sm text-olive-muted">No upcoming events.</p>}
          {past.length > 0 && (
            <details>
              <summary className="cursor-pointer font-semibold">Past ({past.length})</summary>
              <ul className="mt-2 flex flex-col gap-2">{past.map(row)}</ul>
            </details>
          )}
        </>
      )}
    </div>
  )
}

function EditForm({
  event,
  onCancel,
  onSaved,
  onError,
}: {
  event: BakeryEvent
  onCancel: () => void
  onSaved: (events: BakeryEvent[]) => void
  onError: (err: unknown, set: (s: Status) => void) => void
}) {
  const [draft, setDraft] = useState({ ...event, itemsText: event.items.join('\n') })
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const set = (patch: Partial<typeof draft>) => {
    setDraft({ ...draft, ...patch })
    setStatus(null)
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    const fields: EventFields = {
      name: draft.name,
      date: draft.date,
      startTime: draft.startTime,
      endTime: draft.endTime,
      address: draft.address,
      items: draft.itemsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    }
    setSaving(true)
    try {
      onSaved((await adminApi.editEvent(event.id, fields)).events)
    } catch (err) {
      onError(err, setStatus)
    } finally {
      setSaving(false)
    }
  }

  const label = 'flex flex-col gap-1 text-sm font-medium'
  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <label className={label}>
        Event name
        <input className={input} value={draft.name} onChange={(e) => set({ name: e.target.value })} required maxLength={120} />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          Date
          <input type="date" className={input} value={draft.date} onChange={(e) => set({ date: e.target.value })} required />
        </label>
        <label className={label}>
          Start time
          <input type="time" className={input} value={draft.startTime} onChange={(e) => set({ startTime: e.target.value })} required />
        </label>
        <label className={label}>
          End time
          <input type="time" className={input} value={draft.endTime} onChange={(e) => set({ endTime: e.target.value })} required />
        </label>
      </div>
      <label className={label}>
        Address
        <input className={input} value={draft.address} onChange={(e) => set({ address: e.target.value })} required maxLength={300} />
      </label>
      <label className={label}>
        Items available (one per line)
        <textarea className={input} rows={4} value={draft.itemsText} onChange={(e) => set({ itemsText: e.target.value })} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={saving} className="rounded-full bg-maroon px-5 py-1.5 font-semibold text-cream disabled:opacity-50">
          {saving ? 'Saving…' : 'Save event'}
        </button>
        <button type="button" className={smallButton} onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <StatusLine status={status} describe={(p) => fieldLabel(p.split('.')[0])} />
      </div>
    </form>
  )
}
