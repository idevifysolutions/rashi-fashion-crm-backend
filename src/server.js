import { app, shutdown } from './app.js'
import express from 'express'
import { db, users } from './config/db.js'
import { fileURLToPath } from 'node:url'
const port = Number(process.env.PORT || 4000)

let stopping = false
const production = process.env.NODE_ENV === 'production'
if (production && process.argv.includes('--dev')) throw Error('Dev server is disabled in production')
app.get('/health/live', (req, res) => res.sendStatus(stopping ? 503 : 200))
app.get('/health/ready', async (req, res) => {
  try {
    if (stopping) return res.sendStatus(503)
    await db.command({ ping: 1 }, { timeoutMS: 3000 })
    if (
      production &&
      !(await users.findOne(
        { space: 'live', role: 'superadmin', active: true },
        { projection: { _id: 1 } },
      ))
    )
      return res.sendStatus(503)
    res.sendStatus(200)
  } catch {
    res.sendStatus(503)
  }
})
// Only isolated QA harnesses opt into serving a compiled frontend.
if (!production && process.env.QA_UI === '1') {
  app.use(express.static(fileURLToPath(new URL('../../frontend/dist/', import.meta.url))))
}
const host =
  process.env.CONTAINER_NETWORK === '1' || (production && process.env.RENDER === 'true')
    ? '0.0.0.0'
    : '127.0.0.1'
const server = app.listen(port, host, 16384, () => console.log('CRM ready http://localhost:' + port))
server.keepAliveTimeout = 30000
async function stop() {
  if (stopping) return
  stopping = true
  const drained = new Promise((resolve) => server.close(resolve))
  const deadline = setTimeout(() => server.closeAllConnections(), 620000)
  deadline.unref()

  await drained
  clearTimeout(deadline)
  await shutdown()
  process.exit()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
if (process.env.TEST_DB) process.stdin.once('data', stop)
