import type { CheckoutRequest, CheckoutResponse, OrderSummary } from '../../../api/src/checkout-types.ts'

export type { CheckoutRequest, OrderSummary } from '../../../api/src/checkout-types.ts'

const LAST_ORDER_KEY = 'cocoa-sugar:last-order'

export class CheckoutFailed extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** Ask the API for a Square payment link, remember the order, and go to Square's checkout. */
export async function startCheckout(req: CheckoutRequest): Promise<never> {
  const res = await fetch('/api/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new CheckoutFailed(data.error ?? "We couldn't start checkout. Please try again.", res.status)
  const { url, orderId } = data as CheckoutResponse
  try {
    localStorage.setItem(LAST_ORDER_KEY, orderId)
  } catch {
    // fine: Square also sends the order ID back in the address
  }
  window.location.assign(url)
  return new Promise<never>(() => {}) // the page is leaving
}

export function lastOrderId(): string | null {
  try {
    return localStorage.getItem(LAST_ORDER_KEY)
  } catch {
    return null
  }
}

export async function fetchOrder(orderId: string): Promise<OrderSummary> {
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`)
  if (!res.ok) throw new Error(res.status === 404 ? 'Order not found' : `Request failed (${res.status})`)
  return res.json() as Promise<OrderSummary>
}
