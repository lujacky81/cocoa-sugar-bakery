import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { SquareError, type Square, type SquareClient } from 'square'
import {
  clientIp,
  createSessionToken,
  LOGIN_WINDOW_SECONDS,
  loginWindow,
  MAX_FAILS_PER_IP,
  MAX_FAILS_TOTAL,
  SESSION_COOKIE,
  SESSION_SECONDS,
  verifySessionToken,
} from './auth.ts'
import { getCatalog, getRawCatalog, locationLabel } from './catalog.ts'
import { buildOrder, CheckoutError, checkoutSchema, durationMinutes, pickupPaymentNote, redirectUrl, type OrderSummary } from './checkout.ts'
import { addEvents, editEvent, eventSchema, getEvents, importSchema, saveEvents, upcomingEvents } from './events.ts'
import { initialPickupLocationIds, ORIGIN_HEADER, requireOriginHeader, siteUrls, stage } from './config.ts'
import { verifyPassword } from './password.ts'
import { availablePickupSlots } from './pickup.ts'
import { getSecret, type SecretName } from './secrets.ts'
import { getSettings, saveSettings, settingsSchema, VersionConflictError } from './settings.ts'
import { getSquare } from './square.ts'
import { getStore, type Store } from './store.ts'

/** Outside services the API uses; tests pass fakes. */
export interface Deps {
  store: () => Store
  square: () => Promise<SquareClient>
  secret: (name: SecretName) => Promise<string>
  initialLocationIds: string[]
  /** Reject requests without CloudFront's secret header (see config.ts). */
  requireOriginHeader?: boolean
}

const defaultDeps: Deps = {
  store: getStore,
  square: getSquare,
  secret: getSecret,
  initialLocationIds: initialPickupLocationIds,
  requireOriginHeader,
}

/** Compare secrets in constant time (hashing first makes the lengths equal). */
function sameSecret(a: string, b: string): boolean {
  const hash = (v: string) => createHash('sha256').update(v).digest()
  return timingSafeEqual(hash(a), hash(b))
}

export function createApp(deps: Deps = defaultDeps) {
  // All API routes live under /api, matching the CloudFront behavior and the Vite dev proxy.
  const app = new Hono().basePath('/api')
  const settings = () => getSettings(deps.store(), deps.initialLocationIds)

  // Only CloudFront knows this header, so requests straight to the Function URL are refused.
  // That also makes CloudFront-Viewer-Address (used for sign-in limits) trustworthy.
  if (deps.requireOriginHeader) {
    app.use('*', async (c, next) => {
      let expected: string
      try {
        expected = await deps.secret('origin-verify')
      } catch (err) {
        console.error('Reading the origin secret failed', err)
        return c.json({ error: 'Service unavailable' }, 503)
      }
      const got = c.req.header(ORIGIN_HEADER)
      if (!got || !sameSecret(got, expected)) return c.json({ error: 'Forbidden' }, 403)
      await next()
    })
  }

  app.get('/health', (c) => c.json({ ok: true, stage: process.env.STAGE ?? 'local' }))

  // Products, categories and pickup locations from Square, combined with the admin settings.
  app.get('/catalog', async (c) => {
    const catalog = await getCatalog(deps.square, await settings())
    c.header('Cache-Control', 'public, max-age=30')
    return c.json(catalog)
  })

  // Pickup dates and windows a customer can choose right now at one location (PLAN.md section 5).
  app.get('/pickup-dates', async (c) => {
    const id = c.req.query('location')
    const loc = (await settings()).locations.find((l) => l.squareLocationId === id && l.enabled)
    if (!loc) return c.json({ error: 'Unknown pickup location' }, 404)
    // Short cache: slots only change at order deadlines, and checkout checks the slot again anyway.
    c.header('Cache-Control', 'public, max-age=30')
    return c.json({ locationId: loc.squareLocationId, timeZone: loc.timeZone, slots: availablePickupSlots(loc, new Date()) })
  })

  // Upcoming vendor markets and other events, for the Events page.
  app.get('/events', async (c) => {
    const events = upcomingEvents(await getEvents(deps.store()), new Date())
    c.header('Cache-Control', 'public, max-age=60')
    return c.json({ events })
  })

  // Check the cart and pickup choice, then create a Square payment link (PLAN.md section 6).
  app.post('/checkout', async (c) => {
    const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid checkout request' }, 400)
    const req = parsed.data
    const current = await settings()
    const catalog = await getCatalog(deps.square, current)
    const locSettings = current.locations.find((l) => l.squareLocationId === req.locationId)
    let order: Square.Order
    try {
      order = buildOrder(req, catalog, locSettings, new Date())
    } catch (err) {
      if (err instanceof CheckoutError) return c.json({ error: err.message }, err.status)
      throw err
    }
    try {
      const square = await deps.square()
      const res = await square.checkout.paymentLinks.create({
        idempotencyKey: randomUUID(),
        order,
        paymentNote: pickupPaymentNote(order, catalog, locSettings!),
        checkoutOptions: { redirectUrl: redirectUrl(c.req.header('origin'), siteUrls), askForShippingAddress: false },
      })
      const url = res.paymentLink?.url
      const orderId = res.paymentLink?.orderId
      if (!url || !orderId) throw new Error('Square returned no payment link')
      console.info('Checkout started', { orderId, locationId: req.locationId, slot: req.slot, lines: req.items.length })
      c.header('Cache-Control', 'no-store')
      return c.json({ url, orderId })
    } catch (err) {
      console.error('Creating the payment link failed', err instanceof SquareError ? err.errors : err)
      return c.json({ error: "We couldn't start checkout. Please try again in a moment." }, 502)
    }
  })

  // Order details for the confirmation page. Square order IDs are long and random; no personal details are returned.
  app.get('/orders/:id', async (c) => {
    const orderId = c.req.param('id')
    if (!/^[A-Za-z0-9]{10,64}$/.test(orderId)) return c.json({ error: 'Order not found' }, 404)
    c.header('Cache-Control', 'no-store')
    let order: Square.Order | undefined
    try {
      order = (await (await deps.square()).orders.get({ orderId })).order
    } catch (err) {
      if (err instanceof SquareError && err.statusCode === 404) return c.json({ error: 'Order not found' }, 404)
      throw err
    }
    if (!order) return c.json({ error: 'Order not found' }, 404)
    const current = await settings()
    const catalog = await getCatalog(deps.square, current)
    const loc = catalog.locations.find((l) => l.id === order.locationId)
    const pickup = order.fulfillments?.find((f) => f.type === 'PICKUP')?.pickupDetails
    const cents = (m?: Square.Money) => Number(m?.amount ?? 0)
    const summary: OrderSummary = {
      id: order.id ?? orderId,
      paid: (order.tenders?.length ?? 0) > 0 || order.state === 'COMPLETED',
      state: order.state ?? 'UNKNOWN',
      location: loc ? { id: loc.id, name: loc.name, addressLines: loc.addressLines, instructions: loc.instructions } : null,
      pickupAt: pickup?.pickupAt ?? null,
      durationMinutes: durationMinutes(pickup?.pickupWindowDuration),
      timeZone: current.locations.find((l) => l.squareLocationId === order.locationId)?.timeZone ?? 'America/Chicago',
      items: (order.lineItems ?? []).map((li) => ({
        name: li.name ?? 'Item',
        variationName: li.variationName ?? '',
        quantity: Number(li.quantity),
        modifiers: (li.modifiers ?? []).map((m) => m.name ?? '').filter(Boolean),
        total: cents(li.totalMoney),
      })),
      total: cents(order.totalMoney),
    }
    return c.json(summary)
  })

  // ── Admin ───────────────────────────────────────────────────────────
  const isSignedIn = async (c: Context) => {
    const token = getCookie(c, SESSION_COOKIE)
    if (!token) return false
    // No signing secret yet (password never set) means nobody can be signed in.
    const secret = await deps.secret('session-secret').catch(() => undefined)
    return secret !== undefined && verifySessionToken(token, secret)
  }

  app.use('/admin/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    // Changes must be JSON. Together with the SameSite=Strict cookie, this blocks other sites from
    // submitting requests with an admin's cookie (a cross-site JSON request needs CORS, which isn't allowed).
    if (c.req.method !== 'GET' && !c.req.header('content-type')?.startsWith('application/json')) {
      return c.json({ error: 'Expected JSON' }, 415)
    }
    const path = c.req.path
    if (path !== '/api/admin/login' && path !== '/api/admin/session' && !(await isSignedIn(c))) {
      return c.json({ error: 'Not signed in' }, 401)
    }
    await next()
  })

  app.get('/admin/session', async (c) => c.json({ signedIn: await isSignedIn(c) }))

  app.post('/admin/login', async (c) => {
    const store = deps.store()
    const ip = clientIp(c.req.header('cloudfront-viewer-address'))
    const w = loginWindow()
    const ipKey = `login-fail:ip:${ip}:${w}`
    const allKey = `login-fail:all:${w}`
    const [ipFails, allFails] = await Promise.all([store.getCount(ipKey), store.getCount(allKey)])
    if (ipFails >= MAX_FAILS_PER_IP || allFails >= MAX_FAILS_TOTAL) {
      const retryAfter = (w + 1) * LOGIN_WINDOW_SECONDS - Math.floor(Date.now() / 1000)
      console.warn('Admin login blocked (too many failures)', { ip, ipFails, allFails })
      c.header('Retry-After', String(retryAfter))
      return c.json({ error: `Too many failed sign-in attempts. Try again in ${Math.ceil(retryAfter / 60)} minutes.` }, 429)
    }

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const password = typeof body?.password === 'string' && body.password.length <= 1024 ? body.password : ''

    let hash: string
    try {
      hash = await deps.secret('admin-password-hash')
    } catch (err) {
      console.error('Admin password hash is not set', err)
      return c.json({ error: 'The admin password has not been set up yet.' }, 503)
    }

    if (!password || !(await verifyPassword(password, hash))) {
      await Promise.all([store.increment(ipKey, LOGIN_WINDOW_SECONDS), store.increment(allKey, LOGIN_WINDOW_SECONDS)])
      console.warn('Admin login failed', { ip })
      return c.json({ error: 'Wrong password' }, 401)
    }

    setCookie(c, SESSION_COOKIE, createSessionToken(await deps.secret('session-secret')), {
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/api/admin',
      maxAge: SESSION_SECONDS,
    })
    console.info('Admin login succeeded', { ip })
    return c.json({ ok: true })
  })

  app.post('/admin/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/api/admin', secure: true, sameSite: 'Strict' })
    return c.json({ ok: true })
  })

  // Settings plus what the form needs to choose from: every Square location and item.
  app.get('/admin/settings', async (c) => {
    const [current, raw] = await Promise.all([settings(), getRawCatalog(deps.square)])
    return c.json({
      settings: current,
      squareLocations: raw.locations
        .filter((l) => l.id && l.status !== 'INACTIVE')
        .map((l) => ({ id: l.id!, name: locationLabel(l), timeZone: l.timezone ?? 'America/Chicago' })),
      items: raw.objects
        .filter((o) => o.type === 'ITEM' && !o.isDeleted && o.itemData?.name && !o.itemData.isArchived)
        .map((o) => ({ id: o.id!, name: o.type === 'ITEM' ? o.itemData!.name! : '' }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    })
  })

  app.put('/admin/settings', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const version = body?.version as number
    if (!Number.isInteger(version) || version < 0) return c.json({ error: 'Missing settings version' }, 400)
    const parsed = settingsSchema.safeParse(body?.settings)
    if (!parsed.success) {
      return c.json(
        {
          error: 'Some settings are not valid',
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
        400,
      )
    }
    try {
      const saved = await saveSettings(deps.store(), parsed.data, version)
      console.info('Admin settings saved', { version: saved.version })
      return c.json({ settings: saved })
    } catch (err) {
      if (err instanceof VersionConflictError) {
        return c.json({ error: 'Someone else saved changes while you were editing. Reload the page to see them.' }, 409)
      }
      throw err
    }
  })

  // Events: every saved one (past ones too, until they're dropped), and the JSON import.
  app.get('/admin/events', async (c) => c.json({ events: await deps.store().getEvents() }))

  const invalid = (c: Context, error: string, issues: { path: PropertyKey[]; message: string }[]) =>
    c.json({ error, issues: issues.slice(0, 20).map((i) => ({ path: i.path.map(String).join('.'), message: i.message })) }, 400)

  // Pasted events are always added as new ones (the planning tool has no ids to match on).
  app.post('/admin/events/import', async (c) => {
    const parsed = importSchema.safeParse(await c.req.json().catch(() => undefined))
    if (!parsed.success) return invalid(c, 'The events could not be imported', parsed.error.issues)
    const store = deps.store()
    const result = addEvents(await store.getEvents(), parsed.data, new Date())
    await saveEvents(store, result.events)
    console.info('Events imported', { added: result.added, skipped: result.skipped, total: result.events.length })
    return c.json(result)
  })

  app.put('/admin/events/:id', async (c) => {
    const parsed = eventSchema.safeParse(await c.req.json().catch(() => undefined))
    if (!parsed.success) return invalid(c, 'The event could not be saved', parsed.error.issues)
    const store = deps.store()
    const next = editEvent(await store.getEvents(), c.req.param('id'), parsed.data, new Date())
    if (!next) return c.json({ error: 'Event not found. It may have been deleted; reload the page.' }, 404)
    await saveEvents(store, next)
    return c.json({ events: next })
  })

  app.delete('/admin/events/:id', async (c) => {
    const store = deps.store()
    const events = await store.getEvents()
    const next = events.filter((e) => e.id !== c.req.param('id'))
    if (next.length === events.length) return c.json({ error: 'Event not found' }, 404)
    await saveEvents(store, next)
    return c.json({ events: next })
  })

  app.notFound((c) => c.json({ error: 'Not found' }, 404))

  app.onError((err, c) => {
    console.error(`[${stage}]`, err)
    return c.json({ error: 'Internal error' }, 500)
  })

  return app
}

export const app = createApp()
