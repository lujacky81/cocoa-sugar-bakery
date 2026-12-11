import { createHmac, timingSafeEqual } from 'node:crypto'

// Admin sessions: a signed cookie (HMAC-SHA256) that expires after 7 days. No session table needed;
// changing the admin password also replaces the signing secret, which signs everyone out.

export const SESSION_COOKIE = 'csb_admin'
export const SESSION_SECONDS = 7 * 24 * 60 * 60

// Failed-login limits, per 15-minute window.
export const LOGIN_WINDOW_SECONDS = 15 * 60
export const MAX_FAILS_PER_IP = 5
export const MAX_FAILS_TOTAL = 20

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url')
}

export function createSessionToken(secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url')
  return `${payload}.${sign(payload, secret)}`
}

export function verifySessionToken(token: string | undefined, secret: string, now = Date.now()): boolean {
  if (!token) return false
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra !== undefined) return false
  const expected = Buffer.from(sign(payload, secret))
  const actual = Buffer.from(signature)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { exp?: unknown }
    return typeof exp === 'number' && exp * 1000 > now
  } catch {
    return false
  }
}

/**
 * The visitor's IP. Behind CloudFront this is the CloudFront-Viewer-Address header ("ip:port"),
 * which CloudFront sets itself (a visitor can't fake it). Locally there is none.
 */
export function clientIp(viewerAddress: string | undefined): string {
  if (!viewerAddress) return 'unknown'
  const i = viewerAddress.lastIndexOf(':')
  return i > 0 ? viewerAddress.slice(0, i) : viewerAddress
}

export function loginWindow(now = Date.now()): number {
  return Math.floor(now / 1000 / LOGIN_WINDOW_SECONDS)
}
