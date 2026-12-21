import { randomBytes, createHash } from 'node:crypto'
import { db } from '../config/db.js'
const keys = db.collection('passwordRecovery')
await keys.createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
const digest = (value) => createHash('sha256').update(value).digest('hex')
export async function issue(user) {
  const key = randomBytes(24).toString('base64url')
  await keys.replaceOne(
    { _id: user.id },
    { _id: user.id, version: user.version, digest: digest(key), expires: new Date(Date.now() + 900000) },
    { upsert: true },
  )
  return key
}
export async function valid(user, key, consume) {
  const filter = { _id: user.id, version: user.version, digest: digest(key), expires: { $gt: new Date() } }
  return consume ? (await keys.deleteOne(filter)).deletedCount === 1 : !!(await keys.findOne(filter))
}
