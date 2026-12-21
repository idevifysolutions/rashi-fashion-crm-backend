import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { api, check } from '../controllers/crm.js'
import { admit } from '../middleware/http.js'
import { endpoints } from './endpoints.js'
export const router = Router()
const recoveryLimit = rateLimit({
  windowMs: 60000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many recovery requests. Try again later.' },
})
function guard(req, res, next) {
  if (['verifyKey', 'reset'].includes(req.body?.action)) return recoveryLimit(req, res, next)
  next()
}
async function handle(req, res) {
  res.set('Cache-Control', 'no-store')
  try {
    check(
      (req.method === 'GET' || req.is('application/json')) && typeof req.body?.action === 'string',
      'Choose an API action',
    )
    res.json(await api(req, res))
  } catch (e) {
    if (!e.expected && e.code !== 11000) console.error(e.message)
    res
      .status(e.status || 400)
      .json({
        error: e.expected
          ? e.message
          : e.code === 11000
            ? e.message.includes('one_active_manager_per_branch')
              ? 'This branch already has an Admin. Edit or remove the current Admin first.'
              : req.body.action === 'report'
                ? 'This daily report has already been submitted.'
                : 'Already assigned or already exists.'
            : 'Request failed. Please retry.',
      })
  }
}
function endpoint(action, resource) {
  return [
    (req, res, next) => {
      req.body = { ...(req.method === 'GET' ? req.query : req.body), action }
      if (req.params.id) req.body.id = req.params.id
      next()
    },
    guard,
    admit,
    async (req, res) => {
      if (!resource) return handle(req, res)
      res.set('Cache-Control', 'no-store')
      try {
        const data = await api(req, res)
        if (!data.u) return res.status(401).json({ error: 'Sign in to continue.' })
        if (resource === 'reports' && data.u.role === 'enduser')
          return res.status(403).json({ error: 'Access denied' })
        res.json(resource === 'reports' ? (data.reports ?? data.todaySales) : data.visits)
      } catch (error) {
        res.status(error.status || 400).json({ error: error.expected ? error.message : 'Request failed' })
      }
    },
  ]
}
for (const [action, path] of Object.entries(endpoints)) router.post('/' + path, ...endpoint(action))
router.get('/dashboard', ...endpoint('state'))
router.get('/reports', ...endpoint('state', 'reports'))
router.get('/visits', ...endpoint('state', 'visits'))
router.patch('/users/:id', ...endpoint('edit'))
router.delete('/users/:id', ...endpoint('remove'))
router.patch('/visits/:id', ...endpoint('requirement'))
router.delete('/salespeople/:id', ...endpoint('removeSalesperson'))
// Compatibility for deployed clients and operator tools.
router.post('/', guard, admit, handle)
