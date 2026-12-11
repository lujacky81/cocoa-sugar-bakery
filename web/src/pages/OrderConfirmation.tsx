import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { cart } from '../lib/cart.ts'
import { formatPrice, shortLocationName } from '../lib/catalog.ts'
import { fetchOrder, lastOrderId, type OrderSummary } from '../lib/checkout.ts'

type State = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; order: OrderSummary }

const POLL_TRIES = 6
const POLL_MS = 2000

function formatPickup(order: OrderSummary): string {
  if (!order.pickupAt) return 'Pickup time not set'
  const start = new Date(order.pickupAt)
  const end = new Date(start.getTime() + order.durationMinutes * 60_000)
  const tz = order.timeZone
  const day = start.toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' })
  const time = (d: Date) => d.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
  return order.durationMinutes ? `${day}, ${time(start)} – ${time(end)}` : `${day}, ${time(start)}`
}

/** Square sends customers here after paying. Shows the order, pickup time and instructions. */
export default function OrderConfirmation() {
  const [params] = useSearchParams()
  const orderId = params.get('orderId') ?? lastOrderId()
  const [state, setState] = useState<State>(orderId ? { status: 'loading' } : { status: 'missing' })

  useEffect(() => {
    if (!orderId) return
    let active = true
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      fetchOrder(orderId).then(
        (order) => {
          if (!active) return
          // Square can send the customer back a moment before the payment is recorded: check again briefly.
          if (!order.paid && ++tries < POLL_TRIES) timer = setTimeout(load, POLL_MS)
          if (order.paid) cart.clear()
          setState({ status: 'ready', order })
        },
        (err: Error) => active && setState({ status: 'error', message: err.message }),
      )
    load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [orderId])

  return (
    <section className="mx-auto max-w-2xl px-6 py-12">
      <title>Order confirmation · Cocoa Sugar Bakery</title>
      {state.status === 'loading' && <p className="text-olive-muted">Loading your order…</p>}
      {state.status === 'missing' && (
        <p>
          We couldn't find an order to show. If you just paid, check your email or text for Square's receipt.{' '}
          <Link to="/shop" className="underline">
            Back to the shop
          </Link>
        </p>
      )}
      {state.status === 'error' && (
        <p>
          We couldn't load your order ({state.message}). If you paid, Square has sent your receipt. Questions? Use "Text us" below.
        </p>
      )}
      {state.status === 'ready' && <OrderDetails order={state.order} />}
    </section>
  )
}

function OrderDetails({ order }: { order: OrderSummary }) {
  return (
    <div className="flex flex-col gap-6">
      {order.paid ? (
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-maroon">Thank you! Your order is placed.</h1>
          <p className="mt-2 text-maroon/80">Square has sent your receipt. We'll see you at pickup.</p>
        </div>
      ) : (
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-maroon">Payment not completed</h1>
          <p className="mt-2">
            We haven't received payment for this order yet. If you left checkout early, your cart is still saved.{' '}
            <Link to="/cart" className="font-semibold underline">
              Return to your cart
            </Link>
          </p>
        </div>
      )}

      <div className="rounded-xl bg-cream/60 p-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-maroon/70">Pickup</p>
        <p className="text-lg font-semibold">{formatPickup(order)}</p>
        {order.location && (
          <>
            <p className="mt-1">{shortLocationName(order.location.name)}</p>
            <p className="text-sm text-maroon/80">{order.location.addressLines.join(', ')}</p>
            {order.location.instructions && <p className="mt-3 whitespace-pre-line text-sm">{order.location.instructions}</p>}
          </>
        )}
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-maroon/70">Your order</p>
        <ul className="flex flex-col gap-1">
          {order.items.map((item, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span>
                {item.quantity} × {item.name}
                {item.variationName && ` (${item.variationName})`}
                {item.modifiers.length > 0 && <span className="text-sm text-maroon/80"> · {item.modifiers.join(', ')}</span>}
              </span>
              <span>{formatPrice(item.total)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex justify-between border-t border-maroon/20 pt-2 font-semibold">
          <span>Total</span>
          <span>{formatPrice(order.total)}</span>
        </p>
      </div>

      <Link to="/shop" className="self-start underline">
        Back to the shop
      </Link>
    </div>
  )
}
