import '../config/db.js'
import cors from 'cors'
import helmet from 'helmet'
import express from 'express'
const env = process.env
const production = env.NODE_ENV === 'production'
const webOrigin = env.FRONTEND_ORIGIN || (production ? env.PUBLIC_ORIGIN : 'http://localhost:5173')
if (new URL(webOrigin).origin !== webOrigin || (production && !webOrigin.startsWith('https://')))
  throw Error('FRONTEND_ORIGIN must be an exact origin without a trailing slash')
// Keep MongoDB and heap use bounded when polling clients reconnect together.
function admission(concurrency, waitMs) {
  let inflight = 0
  const queue = new Set()
  return (req, res, next) => {
    const reject = () => res.status(503).set('Retry-After', '3').json({ error: 'Busy, retry shortly.' })
    let timeout
    function enter() {
      clearTimeout(timeout)
      queue.delete(enter)
      inflight++
      res.once('close', () => {
        inflight--
        const first = queue.values().next().value
        if (first) setImmediate(drain)
      })
      next()
    }
    function drain() {
      while (inflight < concurrency && queue.size) queue.values().next().value()
    }
    if (inflight < concurrency && !queue.size) return enter()
    if (queue.size >= 10000) return reject()
    queue.add(enter)
    timeout = setTimeout(() => {
      queue.delete(enter)
      reject()
    }, waitMs)
    res.once('close', () => {
      queue.delete(enter)
      clearTimeout(timeout)
    })
  }
}
const loginGate = admission(12, 600000),
  dashboardGate = admission(384, 10000)

export function configureHttp(app) {
  app.use(
    helmet({
      contentSecurityPolicy: false,
      strictTransportSecurity: false,
      crossOriginResourcePolicy: false,
    }),
  )
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    })
    if (production) res.set('Strict-Transport-Security', 'max-age=31536000')
    next()
  })
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin')
    const own = production ? env.PUBLIC_ORIGIN : 'http://' + req.headers.host
    const allowedHost = production
      ? new URL(own).host === req.headers.host
      : ['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname)
    res.vary('Origin')
    if (!allowedHost || (origin && origin !== webOrigin && origin !== own))
      return res.status(400).json({ error: 'Invalid origin' })

    next()
  })
  app.use(
    '/api',
    cors({
      origin: true,
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type'],
      exposedHeaders: ['Date'],
      maxAge: 600,
    }),
  )
  app.use(express.json({ limit: '48kb' }))
  app.use('/api', (err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request format' })
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request exceeds 48 KB' })
    next(err)
  })
}
export function admit(req, res, next) {
  return (req.body?.action === 'login' ? loginGate : dashboardGate)(req, res, next)
}
