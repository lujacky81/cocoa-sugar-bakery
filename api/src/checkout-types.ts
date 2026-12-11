// Checkout shapes shared by the API and the web app (type-only).

export interface CheckoutLine {
  variationId: string
  modifierIds: string[]
  quantity: number
}

export interface CheckoutRequest {
  locationId: string
  /** The chosen pickup slot: its date and window start, as listed by /api/pickup-dates. */
  slot: { date: string; start: string }
  items: CheckoutLine[]
}

export interface CheckoutResponse {
  /** Square's hosted checkout page. */
  url: string
  orderId: string
}

export interface OrderSummary {
  id: string
  /** True once Square has taken payment. */
  paid: boolean
  state: string
  location: { id: string; name: string; addressLines: string[]; instructions: string } | null
  pickupAt: string | null
  durationMinutes: number
  timeZone: string
  items: { name: string; variationName: string; quantity: number; modifiers: string[]; total: number }[]
  total: number
}
