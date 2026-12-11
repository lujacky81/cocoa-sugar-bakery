import { Hono } from 'hono'

// All API routes live under /api, matching the CloudFront behavior and the Vite dev proxy.
export const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ ok: true, stage: process.env.STAGE ?? 'local' }))

app.notFound((c) => c.json({ error: 'Not found' }, 404))

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Internal error' }, 500)
})
