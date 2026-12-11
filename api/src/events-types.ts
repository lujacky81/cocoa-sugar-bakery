// Event shapes shared by the API and the web app (type-only).

/** A vendor market or other event the bakery attends. */
export interface BakeryEvent {
  /** Made by the site when the event is first imported; never changes. */
  id: string
  name: string
  /** "YYYY-MM-DD", bakery time (Central). */
  date: string
  /** "HH:MM", 24-hour. */
  startTime: string
  endTime: string
  address: string
  /** Items for sale there, as free text (they don't have to match Square item names). */
  items: string[]
}

export interface ImportResult {
  added: number
  /** Pasted events already on the calendar (same name, date and start time). */
  skipped: number
  events: BakeryEvent[]
}

/** The editable fields of an event. */
export type EventFields = Omit<BakeryEvent, 'id'>
