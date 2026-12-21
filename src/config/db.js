import { binary } from '../../local-binary.mjs'
import mongoose from 'mongoose'
import { modelsFor } from '../models/index.js'
const { MongoClient } = mongoose.mongo
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) })
const env = process.env
if (env.RENDER_EXTERNAL_URL && !env.PUBLIC_ORIGIN) env.PUBLIC_ORIGIN = env.RENDER_EXTERNAL_URL
if (process.argv.includes('--atlas') && !env.MONGODB_URI?.startsWith('mongodb+srv://'))
  throw Error('Set MONGODB_URI to your Atlas SRV connection string in backend/.env first')
if (env.NODE_ENV === 'production') {
  if (
    !env.MONGODB_URI ||
    !/^mongodb(\+srv)?:\/\//.test(env.MONGODB_URI) ||
    env.TEST_DB ||
    !env.JWT_SECRET ||
    env.JWT_SECRET.length < 48
  )
    throw Error(
      'Production needs an external MongoDB URI, a strong JWT secret (48+ characters) and no test settings',
    )
  if (!env.PUBLIC_ORIGIN?.startsWith('https://') || new URL(env.PUBLIC_ORIGIN).origin !== env.PUBLIC_ORIGIN)
    throw Error('Set PUBLIC_ORIGIN to the exact HTTPS origin without a trailing slash')
}
const pool = {
  maxPoolSize: 64,
  maxConnecting: 8,
  waitQueueTimeoutMS: 12000,
  serverSelectionTimeoutMS: 4000,
}
const testing = env.TEST_DB?.startsWith('crm_test_')
const persistentPreview = testing && env.TEST_DB === 'crm_test_showroom' && env.LOCAL_SHOWROOM === '1'
let mongo
let uri = env.MONGODB_URI
if (testing) {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core')
  const dir = fileURLToPath(new URL('../../.local/showroom-db', import.meta.url))
  if (persistentPreview) mkdirSync(dir, { recursive: true })
  mongo = await MongoMemoryServer.create({
    binary,
    instance: {
      ip: '127.0.0.1',
      storageEngine: 'wiredTiger',
      ...(persistentPreview
        ? { dbPath: dir }
        : { args: ['--wiredTigerCacheSizeGB', '0.35'] }),
    },
  })
  uri = mongo.getUri(env.TEST_DB)
}
if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) {
  throw Error('Configure MONGODB_URI in the backend environment before starting the CRM')
}
const client = new MongoClient(uri, pool)
await client.connect()
export const db = client.db()
const connection = mongoose.createConnection().setClient(client).useDb(db.databaseName)
export const { User, Visit, Report, Branch } = modelsFor(connection)
export async function shutdown() {
  if (!persistentPreview && db.databaseName.startsWith('crm_test_') && env.TEST_DB === db.databaseName)
    await db.dropDatabase()
  await client.close()
  if (mongo) await mongo.stop()
}
export const users = db.collection('users'),
  reports = db.collection('reports'),
  visits = db.collection('visits')
export const branches = {
  Nagpur: ['Rashi Fashion', 'R Studio', 'Gurudev', 'Sitara'],
  Seoni: ['Rashi Fashion', 'R Studio', 'Sitara'],
  Chhindwara: ['Rashi Fashion', 'Gurudev', 'Sitara'],
}
for (const [name, units] of Object.entries(branches)) {
  await db
    .collection('branches')
    .updateOne({ _id: name }, { $setOnInsert: { name, units } }, { upsert: true })
  for (const unit of units)
    await db
      .collection('units')
      .updateOne({ _id: unit }, { $setOnInsert: { name: unit } }, { upsert: true })
}
export const registry = db.collection('branches')
// Upgrade existing branch cards once without replacing their units or photos.
await registry.updateMany(
  { _id: { $in: Object.keys(branches) }, units: { $not: /^sitara$/i } },
  { $addToSet: { units: 'Sitara' } },
)
for (const item of await registry.find({ name: { $ne: 'Online' } }).toArray()) {
  if (typeof item.name === 'string' && Array.isArray(item.units))
    Object.defineProperty(branches, item.name, {
      enumerable: true,
      writable: true,
      configurable: true,
      value: item.units,
    })
}
await users.createIndex(
  { space: 1, role: 1 },
  { unique: true, partialFilterExpression: { role: 'superadmin' } },
)
await visits.createIndex({ space: 1, branch: 1, unit: 1, created: -1 })
await users.createIndex(
  { space: 1, branch: 1 },
  {
    name: 'one_active_manager_per_branch',
    unique: true,
    partialFilterExpression: { role: 'admin', active: true },
  },
)
await users.createIndex({ space: 1, id: 1 }, { unique: true })
await users.createIndex({ space: 1, role: 1, active: 1, branch: 1 })
await users.createIndex({ space: 1, role: 1, active: 1, branch: 1, login: 1 })
await users.createIndex({ space: 1, role: 1, active: 1, login: 1 })
await users.createIndex(
  { space: 1, phone: 1, active: 1 },
  { partialFilterExpression: { phone: { $exists: true } } },
)
await users.createIndex(
  { space: 1, email: 1, active: 1 },
  { partialFilterExpression: { email: { $exists: true } } },
)
await visits.createIndex({ space: 1, id: 1 }, { unique: true })
await visits.createIndex({ space: 1, branch: 1, created: -1 })
await visits.createIndex({ space: 1, branch: 1, staff: 1, created: -1 })
await reports.createIndex({ space: 1, day: -1 })
await users.createIndex({ space: 1, login: 1 }, { unique: true })
await reports.createIndex({ space: 1, branch: 1, unit: 1, day: 1 }, { unique: true })
await visits.createIndex(
  { space: 1, staff: 1 },
  { unique: true, partialFilterExpression: { status: 'Serving' } },
)
for (const c of [users, reports, visits]) await c.createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
