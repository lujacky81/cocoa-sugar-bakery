import type { BakeryEvent, EventFields, ImportResult } from '../../../api/src/events-types.ts'
import type { Settings, StoredSettings } from '../../../api/src/settings-types.ts'

export type { LocationSettings, PickupWindow, Settings, StoredSettings } from '../../../api/src/settings-types.ts'

export interface AdminData {
  settings: StoredSettings
  squareLocations: { id: string; name: string; timeZone: string }[]
  items: { id: string; name: string }[]
}

export class ApiError extends Error {
  status: number
  issues: { path: string; message: string }[]
  constructor(message: string, status: number, issues: { path: string; message: string }[] = []) {
    super(message)
    this.status = status
    this.issues = issues
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.issues)
  return data as T
}

export const adminApi = {
  session: () => call<{ signedIn: boolean }>('GET', '/session'),
  login: (password: string) => call<{ ok: true }>('POST', '/login', { password }),
  logout: () => call<{ ok: true }>('POST', '/logout', {}),
  load: () => call<AdminData>('GET', '/settings'),
  save: (settings: Settings, version: number) => call<{ settings: StoredSettings }>('PUT', '/settings', { settings, version }),
  events: () => call<{ events: BakeryEvent[] }>('GET', '/events'),
  importEvents: (json: unknown) => call<ImportResult>('POST', '/events/import', json),
  editEvent: (id: string, fields: EventFields) => call<{ events: BakeryEvent[] }>('PUT', `/events/${encodeURIComponent(id)}`, fields),
  deleteEvent: (id: string) => call<{ events: BakeryEvent[] }>('DELETE', `/events/${encodeURIComponent(id)}`, {}),
}
