import { users } from '../config/db.js'
// Only combine concurrent state reads. No permission or session data survives a batch.
let batch = []
async function flush() {
  const jobs = batch
  batch = []
  try {
    const ids = [...new Set(jobs.map((j) => j.claims.sub))]
    const records = await users
      .find(
        { space: 'live', active: true, id: { $in: ids } },
        {
          hint: { space: 1, id: 1 },
          projection: { space: 1, id: 1, role: 1, version: 1, name: 1, years: 1, branch: 1, unit: 1 },
        },
      )
      .toArray()
    const byId = new Map(records.map((r) => [r.id, r]))
    for (const { claims, resolve } of jobs) {
      const u = byId.get(claims.sub)
      resolve(u && u.role === claims.role && u.version === claims.v ? u : null)
    }
  } catch (error) {
    for (const j of jobs) j.reject(error)
  }
}
export function identity(claims) {
  return new Promise((resolve, reject) => {
    batch.push({ claims, resolve, reject })
    if (batch.length === 1) setTimeout(flush, 5)
  })
}
