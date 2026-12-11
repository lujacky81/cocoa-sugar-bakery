import { z } from 'zod'
import type { Square } from 'square'
import type { Catalog } from './catalog-types.ts'
import type { CheckoutRequest } from './checkout-types.ts'
import { isSlotAvailable } from './pickup.ts'
import type { LocationSettings } from './settings-types.ts'

export type * from './checkout-types.ts'

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)

export const checkoutSchema = z.object({
  locationId: id,
  slot: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start: z.string().regex(/^\d{2}:\d{2}$/),
  }),
  items: z
    .array(
      z.object({
        variationId: id,
        modifierIds: z.array(id).max(20),
        quantity: z.int().min(1).max(99),
      }),
    )
    .min(1, 'Your cart is empty')
    .max(30),
})

export class CheckoutError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409,
  ) {
    super(message)
  }
}

/** ISO 8601 duration for Square, e.g. 60 → "PT1H", 90 → "PT90M". */
export function isoDuration(minutes: number): string {
  return minutes % 60 === 0 ? `PT${minutes / 60}H` : `PT${minutes}M`
}

/** Square's limit for a payment link's payment note. */
const PAYMENT_NOTE_MAX = 500

/** "Sat, Dec 19, 12:00 PM – 1:00 PM" in the location's time zone. */
export function formatPickupWindow(pickupAt: string, durationMinutes: number, timeZone: string): string {
  const start = new Date(pickupAt)
  const end = new Date(start.getTime() + durationMinutes * 60_000)
  const day = start.toLocaleDateString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' })
  const time = (d: Date) => d.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })
  return durationMinutes ? `${day}, ${time(start)} – ${time(end)}` : `${day}, ${time(start)}`
}

/**
 * Instructions as one paragraph, since Square's receipt email drops line breaks.
 * Lines in a list become a comma list; a blank line ends a sentence:
 * "info:\nName\nCar color\n\nWe will bring it!" → "info: Name, Car color. We will bring it!"
 */
export function flowText(text: string): string {
  const paragraphs = text
    .split(/\r?\n\s*\r?\n/)
    .map((p) =>
      p
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .reduce((out, line) => (!out ? line : /[.!?:,;]$/.test(out) ? `${out} ${line}` : `${out}, ${line}`), ''),
    )
    .filter(Boolean)
  return paragraphs.map((p, i) => (i < paragraphs.length - 1 && !/[.!?]$/.test(p) ? `${p.replace(/[:,;]$/, '')}.` : p)).join(' ')
}

/**
 * The pickup details for Square's payment note, which Square copies into the buyer's confirmation,
 * so customers have the when, where and how in their inbox. Capped at Square's 500 characters.
 */
export function pickupPaymentNote(order: Square.Order, catalog: Catalog, loc: LocationSettings): string {
  const pickup = order.fulfillments?.[0]?.pickupDetails
  const place = catalog.locations.find((l) => l.id === order.locationId)
  const when = pickup?.pickupAt ? formatPickupWindow(pickup.pickupAt, durationMinutes(pickup.pickupWindowDuration), loc.timeZone) : ''
  const where = place?.addressLines.join(', ')
  // One paragraph: Square's receipt email shows the note without its line breaks.
  const note = [`PICKUP: ${when}${where ? ` at ${where}` : ''}.`, flowText(loc.instructions)].filter(Boolean).join(' ')
  return note.length <= PAYMENT_NOTE_MAX ? note : `${note.slice(0, PAYMENT_NOTE_MAX - 1).trimEnd()}…`
}

/** Minutes in a Square duration such as "PT1H" or "PT90M" (0 if unset). */
export function durationMinutes(iso: string | null | undefined): number {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(iso ?? '')
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : 0
}

/**
 * Check a cart against the current catalog, availability and pickup rules, and build the Square order.
 * Prices are never taken from the browser: Square prices the order from the catalog IDs.
 */
export function buildOrder(req: CheckoutRequest, catalog: Catalog, loc: LocationSettings | undefined, now: Date): Square.Order {
  if (!loc || !loc.enabled || !catalog.locations.some((l) => l.id === req.locationId)) {
    throw new CheckoutError('That pickup location is not available.', 400)
  }
  const slot = isSlotAvailable(loc, req.slot.date, req.slot.start, now)
  if (!slot) throw new CheckoutError('That pickup time is no longer available. Please choose another.', 409)

  const lineItems: Square.OrderLineItem[] = req.items.map((line) => {
    const item = catalog.items.find((i) => i.variations.some((v) => v.id === line.variationId))
    const variation = item?.variations.find((v) => v.id === line.variationId)
    if (!item || !variation) throw new CheckoutError('An item in your cart is no longer on the menu.', 409)
    if (!variation.availableAt.includes(req.locationId)) {
      const reason = variation.soldOutAt.includes(req.locationId) ? 'is sold out' : 'is not available'
      throw new CheckoutError(`${item.name} (${variation.name}) ${reason} at this location.`, 409)
    }

    if (new Set(line.modifierIds).size !== line.modifierIds.length) throw new CheckoutError(`${item.name}: an option was chosen twice.`, 400)
    for (const modifierId of line.modifierIds) {
      if (!item.modifierLists.some((l) => l.modifiers.some((m) => m.id === modifierId))) {
        throw new CheckoutError(`${item.name}: one of the chosen options is no longer offered.`, 409)
      }
    }
    for (const list of item.modifierLists) {
      const count = list.modifiers.filter((m) => line.modifierIds.includes(m.id)).length
      if (count < list.minSelected) throw new CheckoutError(`${item.name}: choose at least ${list.minSelected} ${list.name.toLowerCase()}.`, 400)
      if (list.maxSelected > 0 && count > list.maxSelected) {
        throw new CheckoutError(`${item.name}: choose at most ${list.maxSelected} ${list.name.toLowerCase()}.`, 400)
      }
    }

    return {
      catalogObjectId: variation.id,
      quantity: String(line.quantity),
      modifiers: line.modifierIds.length ? line.modifierIds.map((m) => ({ catalogObjectId: m, quantity: '1' })) : undefined,
    }
  })

  return {
    locationId: req.locationId,
    lineItems,
    fulfillments: [
      {
        type: 'PICKUP',
        state: 'PROPOSED',
        pickupDetails: {
          scheduleType: 'SCHEDULED',
          pickupAt: slot.pickupAt,
          pickupWindowDuration: isoDuration(slot.durationMinutes),
          note: 'Website order',
        },
      },
    ],
  }
}

/** Where Square sends the customer after paying: the request's site if it's one of ours, else the default. */
export function redirectUrl(origin: string | undefined, allowed: string[]): string {
  const base = origin && allowed.includes(origin.replace(/\/+$/, '')) ? origin.replace(/\/+$/, '') : allowed[0]
  if (!base) throw new Error('SITE_URLS is not set: no address to send customers back to after paying')
  return `${base}/order/confirmation`
}
