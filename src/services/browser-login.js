import { randomBytes, createHash, pbkdf2, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { users } from '../config/db.js'
const derive = promisify(pbkdf2)
// Client-derived credentials are password equivalents. Only send them over TLS.
// Store a one-way digest, never the credential sent by the browser.
export function digest(key) {
  return createHash('sha256').update(key).digest('hex')
}
export async function enroll(password) {
  const browserSalt = randomBytes(24).toString('hex')
  const key = await derive(password, browserSalt, 600000, 32, 'sha256')
  return { browserSalt, browserVerifier: digest(key) }
}
export function verify(user, credential) {
  if (!user?.browserVerifier || !/^[0-9a-f]{64}$/.test(credential)) return false
  return timingSafeEqual(
    Buffer.from(user.browserVerifier),
    Buffer.from(digest(Buffer.from(credential, 'hex'))),
  )
}
// Combine concurrent username lookups. No verifier or result survives its batch.
let pending = []
async function flush() {
  const jobs = pending
  pending = []
  try {
    const logins = [...new Set(jobs.map((j) => j.login))]
    const rows = await users
      .find(
        { space: 'live', active: true, login: { $in: logins } },
        {
          hint: { space: 1, login: 1 },
          projection: {
            id: 1,
            space: 1,
            version: 1,
            role: 1,
            name: 1,
            branch: 1,
            years: 1,
            unit: 1,
            login: 1,
            browserSalt: 1,
            browserVerifier: 1,
          },
        },
      )
      .toArray()
    const found = new Map(rows.map((u) => [u.login, u]))
    for (const j of jobs) j.resolve(found.get(j.login))
  } catch (e) {
    for (const j of jobs) j.reject(e)
  }
}
export function byLogin(login) {
  return new Promise((resolve, reject) => {
    pending.push({ login, resolve, reject })
    if (pending.length === 1) setTimeout(flush, 3)
  })
}
