import './local-env.ts'
import { serve } from '@hono/node-server'
import { app } from './app.ts'

// Local development server. The Vite dev server proxies /api here.
const port = 8787
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API listening on http://localhost:${info.port}/api/health`)
})
