import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { SquareClient } from 'square'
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
import { getCatalog, getRawCatalog } from './catalog.ts'
import { initialPickupLocationIds, stage } from './config.ts'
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
}

const defaultDeps: Deps = { store: getStore, square: getSquare, secret: getSecret, initialLocationIds: initialPickupLocationIds }

export function createApp(deps: Deps = defaultDeps) {
  // All API routes live under /api, matching the CloudFront behavior and the Vite dev proxy.
  const app = new Hono().basePath('/api')
  const settings = () => getSettings(deps.store(), deps.initialLocationIds)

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
        .map((l) => ({ id: l.id!, name: l.name ?? l.id!, timeZone: l.timezone ?? 'America/Chicago' })),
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

  app.notFound((c) => c.json({ error: 'Not found' }, 404))

  app.onError((err, c) => {
    console.error(`[${stage}]`, err)
    return c.json({ error: 'Internal error' }, 500)
  })

  return app
}

export const app = createApp()
