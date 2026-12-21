import { randomUUID } from 'node:crypto'
// Single-server invalidation. Revalidate periodically even if a write happened externally.
const revisions = new Map(),
  boot = randomUUID()
export function changed(...keys) {
  for (const key of keys) if (key) revisions.set(key, randomUUID())
  if (revisions.size > 50000) {
    revisions.clear()
    revisions.set('generation', randomUUID())
  }
}
export function revision(user) {
  const scope = user.role !== 'superadmin' ? 'branch:' + user.branch : 'owner'
  return [
    boot,
    Math.floor((Date.now() + 19800000) / 86400000),
    revisions.get('generation'),
    user.id,
    user.version,
    revisions.get(scope),
    revisions.get(user.id),
    Math.floor((Date.now() + (parseInt(user.id.slice(0, 4), 16) % 60) * 1000) / 60000),
  ].join(':')
}
// Coalesce concurrent reads of the same manager or owner dashboard.
const pending = new Map()
export function shared(key, load) {
  if (!pending.has(key))
    pending.set(
      key,
      load().finally(() => pending.delete(key)),
    )
  return pending.get(key)
}
