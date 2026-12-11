import { Hono } from 'hono'
import { getCatalog } from './catalog.ts'
import { stage } from './config.ts'
import { getSquare } from './square.ts'

// All API routes live under /api, matching the CloudFront behavior and the Vite dev proxy.
export const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ ok: true, stage: process.env.STAGE ?? 'local' }))

// Products, categories and pickup locations, read from Square (cached for about a minute).
app.get('/catalog', async (c) => {
  const catalog = await getCatalog(getSquare)
  c.header('Cache-Control', 'public, max-age=30')
  return c.json(catalog)
})

app.notFound((c) => c.json({ error: 'Not found' }, 404))

app.onError((err, c) => {
  console.error(`[${stage}]`, err)
  return c.json({ error: 'Internal error' }, 500)
})
