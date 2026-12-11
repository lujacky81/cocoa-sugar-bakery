import { describe, expect, it } from 'vitest'
import { app } from './app.ts'

describe('api', () => {
  it('reports health', async () => {
    const res = await app.request('/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, stage: 'local' })
  })

  it('returns JSON 404 for unknown routes', async () => {
    const res = await app.request('/api/nope')
    expect(res.status).toBe(404)
  })
})
