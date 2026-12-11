import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { MemoryStore } from './store.ts'

const SECRET = 'test-origin-secret-value'

function appWith(requireOriginHeader: boolean, secret: () => Promise<string> = async () => SECRET) {
  const store = new MemoryStore()
  return createApp({
    store: () => store,
    square: async () => {
      throw new Error('not used')
    },
    secret: (name) => (name === 'origin-verify' ? secret() : Promise.resolve('x')),
    initialLocationIds: [],
    requireOriginHeader,
  })
}

describe('origin header check', () => {
  it('lets requests with the right header through', async () => {
    const res = await appWith(true).request('/api/health', { headers: { 'x-origin-verify': SECRET } })
    expect(res.status).toBe(200)
  })

  it('refuses requests without it or with a wrong value, on every route', async () => {
    const app = appWith(true)
    for (const [path, init] of [
      ['/api/health', {}],
      ['/api/health', { headers: { 'x-origin-verify': 'wrong' } }],
      ['/api/health', { headers: { 'x-origin-verify': SECRET.slice(0, -1) } }],
      ['/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"x"}' }],
      ['/api/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
    ] as const) {
      const res = await app.request(path, init)
      expect(res.status, `${path} ${JSON.stringify(init)}`).toBe(403)
    }
  })

  it('fails closed if the secret cannot be read', async () => {
    const app = appWith(true, async () => {
      throw new Error('SSM down')
    })
    const res = await app.request('/api/health', { headers: { 'x-origin-verify': SECRET } })
    expect(res.status).toBe(503)
  })

  it('is off unless asked for (local development)', async () => {
    expect((await appWith(false).request('/api/health')).status).toBe(200)
  })
})
