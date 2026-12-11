import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'

// Admin password hashing with scrypt (Node's built-in crypto, no extra dependency).
// Stored format: scrypt$<log2 N>$<r>$<p>$<salt base64url>$<hash base64url>

const DEFAULTS = { logN: 17, r: 8, p: 1 } // N = 131072: about 0.2-0.5 s per check
const KEY_LENGTH = 32

function derive(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const N = 2 ** logN
  const options: ScryptOptions = { N, r, p, maxmem: 256 * N * r }
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, options, (err, key) => (err ? reject(err) : resolve(key))),
  )
}

export async function hashPassword(password: string, params = DEFAULTS): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, params.logN, params.r, params.p)
  return ['scrypt', params.logN, params.r, params.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [logN, r, p] = parts.slice(1, 4).map(Number)
  if (![logN, r, p].every(Number.isInteger) || logN < 10 || logN > 20) return false
  const salt = Buffer.from(parts[4], 'base64url')
  const expected = Buffer.from(parts[5], 'base64url')
  const actual = await derive(password, salt, logN, r, p)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
