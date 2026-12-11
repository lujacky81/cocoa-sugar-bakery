import { useEffect, useState, type FormEvent } from 'react'
import EventsAdmin from '../components/EventsAdmin.tsx'
import { adminApi, ApiError, type AdminData, type LocationSettings, type Settings } from '../lib/admin.ts'
import { shortLocationName } from '../lib/catalog.ts'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const input = 'rounded-md border border-maroon/30 bg-cream px-2 py-1'
const smallButton = 'rounded-md border border-maroon/40 px-2 py-1 text-sm hover:border-maroon disabled:opacity-40'

export default function Admin() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  useEffect(() => {
    adminApi.session().then((s) => setSignedIn(s.signedIn), () => setSignedIn(false))
  }, [])

  return (
    <section className="mx-auto max-w-3xl px-6 py-10">
      <title>Admin · Cocoa Sugar Bakery</title>
      <meta name="robots" content="noindex, nofollow" />
      {signedIn === null ? (
        <p className="text-olive-muted">Loading…</p>
      ) : signedIn ? (
        <SettingsEditor onSignedOut={() => setSignedIn(false)} />
      ) : (
        <Login onSignedIn={() => setSignedIn(true)} />
      )}
    </section>
  )
}

function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await adminApi.login(password)
      onSignedIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed')
    } finally {
      setBusy(false)
      setPassword('')
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto flex max-w-sm flex-col gap-3">
      <h1 className="text-3xl font-bold text-maroon">Admin sign in</h1>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-semibold">Password</span>
        <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
      </label>
      {error && <p role="alert" className="text-sm font-semibold text-maroon-dark">{error}</p>}
      <button type="submit" disabled={busy || !password} className="rounded-full bg-maroon px-6 py-2 font-semibold text-cream disabled:opacity-50">
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  )
}

/** "23:59" → "11:59 PM" */
function time12(t: string): string {
  const [h, m] = t.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** Plain-language summary of a location's rules, e.g. "Saturday 12:00 PM–1:00 PM pickup: order by Thursday at 11:59 PM." */
function ruleSummary(loc: LocationSettings): string[] {
  return loc.windows.map((w) => {
    const orderDay = WEEKDAYS[(((w.weekday - loc.leadDays) % 7) + 7) % 7]
    const weeks = Math.floor(loc.leadDays / 7)
    const extra = weeks > 0 ? ` (${weeks} week${weeks > 1 ? 's' : ''} before)` : ''
    return `${WEEKDAYS[w.weekday]} ${time12(w.start)}–${time12(w.end)} pickup: order by ${orderDay}${extra} at ${time12(loc.cutoffTime)}.`
  })
}

function SettingsEditor({ onSignedOut }: { onSignedOut: () => void }) {
  const [data, setData] = useState<AdminData | null>(null)
  const [draft, setDraft] = useState<Settings | null>(null)
  const [version, setVersion] = useState(0)
  const [status, setStatus] = useState<{ kind: 'error' | 'ok'; text: string; issues?: { path: string; message: string }[] } | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  const load = () =>
    adminApi.load().then(
      (d) => {
        setData(d)
        const { version: v, updatedAt: _u, ...settings } = d.settings
        setDraft(settings)
        setVersion(v)
        setDirty(false)
      },
      (err) => {
        if (err instanceof ApiError && err.status === 401) onSignedOut()
        else setStatus({ kind: 'error', text: err.message })
      },
    )
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  if (!data || !draft) return <p className="text-olive-muted">{status?.text ?? 'Loading settings…'}</p>

  const update = (fn: (s: Settings) => void) => {
    const next = structuredClone(draft)
    fn(next)
    setDraft(next)
    setDirty(true)
    setStatus(null)
  }
  const locName = (id: string) => data.squareLocations.find((l) => l.id === id)?.name ?? `Unknown location (${id})`
  const unlisted = data.squareLocations.filter((l) => !draft.locations.some((d) => d.squareLocationId === l.id))

  async function save() {
    setSaving(true)
    try {
      const res = await adminApi.save(draft!, version)
      setVersion(res.settings.version)
      setDirty(false)
      setStatus({ kind: 'ok', text: 'Saved. The site uses the new settings within about a minute.' })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onSignedOut()
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Save failed', issues: err instanceof ApiError ? err.issues : [] })
    } finally {
      setSaving(false)
    }
  }

  async function signOut() {
    await adminApi.logout().catch(() => {})
    onSignedOut()
  }

  return (
    <div className="flex flex-col gap-8 pb-24">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold text-maroon">Settings</h1>
        <button type="button" onClick={signOut} className={smallButton}>
          Sign out
        </button>
      </div>
      <p className="text-sm text-olive-muted">
        Products, prices, photos, sold-out status and location addresses come from Square: change those in Square. These settings control pickup
        scheduling and the home page.
      </p>

      <h2 className="text-xl font-bold text-maroon">Pickup locations</h2>
      {draft.locations.map((loc, i) => (
        <fieldset key={loc.squareLocationId} className="flex flex-col gap-4 rounded-xl bg-cream/60 p-4">
          <legend className="sr-only">{locName(loc.squareLocationId)}</legend>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-bold">{shortLocationName(locName(loc.squareLocationId))}</h3>
            <div className="flex gap-1">
              <button type="button" className={smallButton} disabled={i === 0} onClick={() => update((s) => s.locations.splice(i - 1, 0, ...s.locations.splice(i, 1)))} aria-label="Move up">
                ↑
              </button>
              <button
                type="button"
                className={smallButton}
                disabled={i === draft.locations.length - 1}
                onClick={() => update((s) => s.locations.splice(i + 1, 0, ...s.locations.splice(i, 1)))}
                aria-label="Move down"
              >
                ↓
              </button>
              <button
                type="button"
                className={smallButton}
                onClick={() => confirm(`Remove ${locName(loc.squareLocationId)} and its settings?`) && update((s) => s.locations.splice(i, 1))}
              >
                Remove
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2">
            <input type="checkbox" checked={loc.enabled} onChange={(e) => update((s) => (s.locations[i].enabled = e.target.checked))} className="accent-maroon" />
            <span className="font-semibold">Offer pickup here</span>
          </label>

          <div>
            <p className="mb-1 text-sm font-semibold">Pickup windows</p>
            {loc.windows.map((w, j) => (
              <div key={j} className="mb-1 flex flex-wrap items-center gap-2">
                <select aria-label="Day" value={w.weekday} onChange={(e) => update((s) => (s.locations[i].windows[j].weekday = Number(e.target.value)))} className={input}>
                  {WEEKDAYS.map((d, n) => (
                    <option key={d} value={n}>
                      {d}
                    </option>
                  ))}
                </select>
                <input aria-label="Start" type="time" value={w.start} onChange={(e) => update((s) => (s.locations[i].windows[j].start = e.target.value))} className={input} />
                <span>to</span>
                <input aria-label="End" type="time" value={w.end} onChange={(e) => update((s) => (s.locations[i].windows[j].end = e.target.value))} className={input} />
                <button type="button" className={smallButton} onClick={() => update((s) => s.locations[i].windows.splice(j, 1))}>
                  Remove
                </button>
              </div>
            ))}
            <button type="button" className={smallButton} onClick={() => update((s) => s.locations[i].windows.push({ weekday: 6, start: '12:00', end: '13:00' }))}>
              + Add window
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span>Order at least</span>
            <input aria-label="Days in advance" type="number" min={0} max={60} value={loc.leadDays} onChange={(e) => update((s) => (s.locations[i].leadDays = Number(e.target.value)))} className={`${input} w-16`} />
            <span>days before pickup, by</span>
            <input aria-label="Cutoff time" type="time" value={loc.cutoffTime} onChange={(e) => update((s) => (s.locations[i].cutoffTime = e.target.value))} className={input} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>Customers can schedule up to</span>
            <input aria-label="Days ahead" type="number" min={0} max={180} value={loc.maxDaysAhead} onChange={(e) => update((s) => (s.locations[i].maxDaysAhead = Number(e.target.value)))} className={`${input} w-16`} />
            <span>days ahead (the last day counts)</span>
          </div>
          {loc.windows.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-maroon/80">
              {ruleSummary(loc).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}

          <div>
            <p className="mb-1 text-sm font-semibold">Closed dates (no pickup)</p>
            <div className="flex flex-wrap gap-2">
              {loc.closedDates.map((d, j) => (
                <span key={d} className="flex items-center gap-1 rounded-full bg-cream px-3 py-1 text-sm">
                  {d}
                  <button type="button" aria-label={`Remove ${d}`} onClick={() => update((s) => s.locations[i].closedDates.splice(j, 1))} className="font-bold">
                    ×
                  </button>
                </span>
              ))}
              <input
                aria-label="Add closed date"
                type="date"
                value=""
                onChange={(e) => {
                  const d = e.target.value
                  if (d && !loc.closedDates.includes(d)) update((s) => s.locations[i].closedDates.push(d) && s.locations[i].closedDates.sort())
                }}
                className={input}
              />
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-sm font-semibold">Pickup instructions (shown to customers)</span>
            <textarea rows={4} maxLength={2000} value={loc.instructions} onChange={(e) => update((s) => (s.locations[i].instructions = e.target.value))} className={input} />
          </label>

          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">Time zone</span>
            <input value={loc.timeZone} onChange={(e) => update((s) => (s.locations[i].timeZone = e.target.value))} className={input} />
          </label>
        </fieldset>
      ))}

      {unlisted.length > 0 && (
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">Add a Square location:</span>
          <select
            value=""
            onChange={(e) => {
              const loc = data.squareLocations.find((l) => l.id === e.target.value)
              if (loc)
                update((s) =>
                  s.locations.push({
                    squareLocationId: loc.id,
                    enabled: false,
                    windows: [{ weekday: 6, start: '12:00', end: '13:00' }],
                    leadDays: 2,
                    cutoffTime: '23:59',
                    maxDaysAhead: 14,
                    closedDates: [],
                    instructions: '',
                    timeZone: loc.timeZone,
                  }),
                )
            }}
            className={input}
          >
            <option value="">Choose…</option>
            {unlisted.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <h2 className="text-xl font-bold text-maroon">Featured on the home page</h2>
      <div className="flex flex-col gap-2">
        {draft.featuredItemIds.length === 0 && <p className="text-sm text-olive-muted">None chosen: the home page shows the first few products.</p>}
        {draft.featuredItemIds.map((id, i) => (
          <div key={id} className="flex items-center gap-2">
            <span className="flex-1">{data.items.find((it) => it.id === id)?.name ?? 'Item no longer in Square'}</span>
            <button type="button" className={smallButton} disabled={i === 0} onClick={() => update((s) => s.featuredItemIds.splice(i - 1, 0, ...s.featuredItemIds.splice(i, 1)))} aria-label="Move up">
              ↑
            </button>
            <button type="button" className={smallButton} onClick={() => update((s) => s.featuredItemIds.splice(i, 1))}>
              Remove
            </button>
          </div>
        ))}
        {draft.featuredItemIds.length < 12 && (
          <select value="" onChange={(e) => e.target.value && update((s) => s.featuredItemIds.push(e.target.value))} aria-label="Add featured item" className={`${input} self-start`}>
            <option value="">+ Add a product…</option>
            {data.items
              .filter((it) => !draft.featuredItemIds.includes(it.id))
              .map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name}
                </option>
              ))}
          </select>
        )}
      </div>

      <EventsAdmin onSignedOut={onSignedOut} />

      <div className="fixed inset-x-0 bottom-0 border-t border-olive-dark/30 bg-olive/95 py-3">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 px-6">
          <button type="button" onClick={save} disabled={saving || !dirty} className="rounded-full bg-maroon px-6 py-2 font-semibold text-cream disabled:opacity-50">
            {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
          </button>
          {dirty && (
            <button type="button" onClick={load} className={smallButton}>
              Discard changes
            </button>
          )}
          {status && (
            <div role={status.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${status.kind === 'error' ? 'font-semibold text-maroon-dark' : ''}`}>
              {status.text}
              {status.issues?.map((iss) => (
                <div key={iss.path + iss.message}>
                  {describePath(iss.path, draft, locName)}: {iss.message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** "locations.0.windows.1.end" → "Coppell, pickup window 2, end" */
function describePath(path: string, draft: Settings, locName: (id: string) => string): string {
  const parts = path.split('.')
  if (parts[0] === 'locations' && parts[1] !== undefined) {
    const loc = draft.locations[Number(parts[1])]
    const rest = parts.slice(2)
    const where = rest[0] === 'windows' ? `pickup window ${Number(rest[1]) + 1}${rest[2] ? `, ${rest[2]}` : ''}` : rest.join(' ')
    return [loc ? shortLocationName(locName(loc.squareLocationId)) : 'Location', where].filter(Boolean).join(', ')
  }
  return path
}
