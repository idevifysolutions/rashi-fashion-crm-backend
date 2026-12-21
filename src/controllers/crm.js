import { submitReport } from './reports.js'
import { dashboard } from './dashboard.js'
import { issue, valid } from '../services/recovery.js'
import { identity } from '../services/identity.js'
import { serial, expand, floorWrite } from '../services/operations.js'
import { enroll, verify, byLogin } from '../services/browser-login.js'
import { createHmac } from 'node:crypto'
import { promisify } from 'node:util'
import { changed } from '../services/updates.js'
import { authorize } from '../middleware/rbac.js'
import { users, visits, branches, User } from '../config/db.js'
const day = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10)
import { randomUUID, randomBytes, scrypt, createSecretKey, timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
const env = process.env,
  secret = createSecretKey(env.JWT_SECRET ? Buffer.from(env.JWT_SECRET) : randomBytes(48))
const salt = () => randomBytes(16).toString('hex')
const derive = promisify(scrypt)
let hashing = 0
async function legacyHash(password, s) {
  if (hashing >= 32)
    throw Object.assign(Error('Sign-in busy. Please retry.'), { expected: true, status: 503 })
  hashing++
  try {
    return (await derive(password, s, 32)).toString('hex')
  } finally {
    hashing--
  }
}
const hash = (p) => bcrypt.hash(p, 12)
const matches = async (u, p) =>
  u?.hash?.startsWith('$2')
    ? bcrypt.compare(p, u.hash)
    : u?.hash && timingSafeEqual(Buffer.from(u.hash), Buffer.from(await legacyHash(p, u.salt)))

export function check(ok, message = 'Permission denied or invalid input') {
  if (!ok) throw Object.assign(Error(message), { expected: true })
}
const attempts = new Map()
function limit(key, n, ms) {
  let entry = attempts.get(key)
  if (!entry || entry.end < Date.now()) attempts.set(key, (entry = { count: 0, end: Date.now() + ms }))
  check(++entry.count <= n, 'Too many attempts. Try again later.')
}
setInterval(() => {
  for (const map of [attempts]) for (const [k, v] of map) if (v.end < Date.now()) map.delete(k)
}, 60000).unref()
const production = env.NODE_ENV === 'production'
const crossSite = production && env.CROSS_SITE_COOKIE === 'true'
const cookie = {
  httpOnly: true,
  sameSite: crossSite ? 'none' : 'strict',
  path: '/',
  secure: production,
  ...(crossSite ? { partitioned: true } : {}),
}
const sessionName = !production && env.LOCAL_SHOWROOM === '1' ? 'crm_showroom' : 'crm'
function auth(req, name) {
  const pair = req.headers.cookie
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + '='))
  if (!pair) return null
  try {
    return jwt.verify(pair.slice(name.length + 1), secret, { algorithms: ['HS256'] })
  } catch {
    return null
  }
}
function sign(res, u, remember = true) {
  const name = sessionName
  res.cookie(
    name,
    jwt.sign({ sub: u.id, role: u.role, space: u.space, v: u.version }, secret, { expiresIn: '12h' }),
    remember ? { ...cookie, maxAge: 43200000 } : cookie,
  )
  return {}
}
export async function api(req, res) {
  const b = req.body,
    a = b.action
  check(!req.get('X-Demo') || req.get('X-Demo') === '0', 'Refresh the CRM to sign in.')
  const claims = auth(req, sessionName)
  const space = 'live',
    base = { space }
  const u =
    claims?.space === space &&
    (a === 'state'
      ? await identity(claims)
      : await users.findOne(
          { space, id: claims.sub, role: claims.role, active: true, version: claims.v },
          { projection: ['password', 'changePhone', 'issueKey'].includes(a) ? {} : { hash: 0, salt: 0 } },
        ))
  const allowed = (v) =>
    v &&
    (v.role === 'superadmin' ||
      (typeof v.branch === 'string' &&
        Object.hasOwn(branches, v.branch) &&
        (v.role === 'admin' || (v.role === 'enduser' && branches[v.branch].includes(v.unit)))))
  if (u && !allowed(u)) {
    if (a === 'state' || a === 'logout') {
      res.clearCookie(sessionName, cookie)
      return { setup: false }
    }
    check(false, 'Account no longer active')
  }
  authorize(u, a)
  if (u && u.role !== 'superadmin' && a !== 'logout' && Object.hasOwn(b, 'branch') && b.branch !== u.branch)
    throw Object.assign(Error('Access limited to your assigned branch'), { expected: true, status: 403 })
  const owner = u?.role === 'superadmin',
    manager = u?.role === 'admin'
  function str(k, optional = false) {
    const v = b[k] ?? ''
    check(typeof v === 'string' && (optional || v.trim()) && v.length <= 300, 'Check ' + k)
    return v.trim()
  }
  function num(k, max = 1e10, min = 0) {
    const n = Number(str(k))
    check(
      Number.isFinite(n) && n >= min && n <= max && Math.abs(n * 100 - Math.round(n * 100)) < 0.0001,
      'Check ' + k,
    )
    return n
  }
  function phone(optional = false) {
    const p = str('phone', optional)
    check(!p || /^\d{10}$/.test(p), 'Enter a 10-digit phone number')
    return p
  }
  async function account(batched = false) {
    const login = str('login').toLowerCase()
    const key = login.replace(/[ ()-]/g, '').replace(/^\+91/, '')
    if (batched && (!login.includes('@') || login.endsWith('@rashi.local')) && !/^\d{10}$/.test(key))
      return byLogin(login)
    if (!/^\d{10}$/.test(key))
      return users.findOne({ space, active: true, $or: [{ login }, { email: login }] })
    const records = await users.find({ space, active: true, phone: key }).limit(2).toArray()
    check(records.length < 2, 'Shared mobile number. Please use your username.')
    return records[0]
  }
  function password() {
    let p = str('password')
    check(p.length === 9 && p === b.password, 'Use exactly 9 characters without surrounding spaces')
    return p
  }
  async function create(role, name, phone, branch, unit) {
    const login = str('username', true).toLowerCase() || role + '.' + salt().slice(0, 12) + '@rashi.local'
    check(
      /^[a-z][a-z0-9._-]{2,49}$/.test(login) || (!b.username && login.endsWith('@rashi.local')),
      'Username must start with a letter and use 3–50 letters, digits, dots, hyphens or underscores',
    )
    const p = str('password', true) ? password() : randomBytes(9).toString('base64url').slice(0, 9)
    const s = salt()
    await User.create({
      ...base,
      role,
      name,
      phone,
      branch,
      unit,
      login,
      salt: s,
      hash: await hash(p),
      active: true,
      version: 0,
      id: randomUUID(),
      ...(await enroll(p)),
    })
    changed(role === 'admin' ? 'owner' : 'branch:' + branch)
    return { login, password: p }
  }
  async function replace(v, p) {
    const s = salt()
    check(
      (
        await users.updateOne(
          { space, id: v.id, version: v.version },
          { $set: { salt: s, hash: await hash(p), ...(await enroll(p)) }, $inc: { version: 1 } },
        )
      ).matchedCount,
    )
    changed(v.id)
  }
  if (a === 'loginSalt') {
    const v = await account(true)
    if (allowed(v) && !v.browserSalt) return { legacy: true }
    return {
      salt:
        (allowed(v) && v.browserSalt) ||
        createHmac('sha256', secret)
          .update('unknown:' + str('login').toLowerCase())
          .digest('hex')
          .slice(0, 48),
    }
  }
  if (a === 'browserLogin') {
    limit('login:' + str('login').toLowerCase(), 15, 60000)
    const v = await account(true)
    check(allowed(v) && verify(v, str('credential')), 'Invalid username or password')
    const initial = await dashboard(v, { space, str, b, day })
    sign(res, v, b.remember === 'on')
    return initial
  }
  if (a === 'login') {
    limit('login:' + str('login').toLowerCase(), 15, 60000)
    const v = await account()
    check(allowed(v) && (await matches(v, str('password'))), 'Invalid username or password')
    if (!v.browserSalt)
      await users.updateOne(
        { _id: v._id, version: v.version, browserSalt: { $exists: false } },
        { $set: await enroll(str('password')) },
      )
    return sign(res, v, b.remember === 'on')
  }
  if (a === 'logout') {
    res.clearCookie(sessionName, cookie)
    return {}
  }
  if (a === 'state' && !u) return { setup: false }
  if (a === 'issueKey') {
    limit('issue:' + u.id, 10, 600000)
    check(await matches(u, str('current')), 'Incorrect password')
    const v = await users.findOne({ space, id: str('id'), active: true })
    check(
      allowed(v) &&
        ((owner && v.role === 'admin') || (manager && v.role === 'enduser' && v.branch === u.branch)),
      'Account unavailable',
    )
    return { login: v.login, key: await issue(v) }
  }
  if (a === 'verifyKey' || a === 'reset') {
    const id = str('login').toLowerCase()
    limit('recover:' + id, 12, 600000)
    const v = await users.findOne({ space, login: id, active: true })
    const p = a === 'reset' ? password() : null
    if (p) check(p === str('confirm'), 'Passwords do not match')
    check(allowed(v) && (await valid(v, str('key'), !!p)), 'Invalid ID or expired recovery key')
    if (p) await replace(v, p)
    return {}
  }
  check(u, 'Sign in again')
  const branch = owner ? b.branch : u.branch
  if (['branch', 'unit'].includes(a))
    return serial('registry', () => expand({ a, str, check, photo: b.photo ?? '' }))
  if (a === 'changePhone') {
    limit('change:' + u.id, 5, 600000)
    check(await matches(u, str('current')), 'Incorrect password')
    const number = phone()
    check(
      !(await users.findOne({ space, active: true, phone: number })),
      'This number is already registered',
    )
    check(
      (
        await users.updateOne(
          { space, id: u.id, version: u.version },
          { $set: { phone: number }, $inc: { version: 1 } },
        )
      ).matchedCount,
    )
    changed('owner', u.id)
    res.clearCookie(sessionName, cookie)
    return {}
  }
  if (a === 'password') {
    check(await matches(u, str('current')), 'Incorrect password')
    await replace(u, password())
    return {}
  }
  if (a === 'state') return dashboard(u, { space, str, b, day })
  if (['add', 'edit', 'remove'].includes(a)) {
    check(owner || manager)
    const invalidate = () => changed(owner ? 'owner' : 'branch:' + branch, b.id)
    const role = owner ? 'admin' : 'enduser',
      where = { space, active: true, role, ...(owner ? {} : { branch, unit: { $type: 'string' } }) }
    if (a !== 'add') {
      const v = await users.findOne({ ...where, id: str('id') })
      check(v)
      if (a === 'remove') {
        check(
          !(await visits.findOne({ space, staff: v.id, status: 'Serving' })),
          'Finish this customer first',
        )
        await users.updateOne({ _id: v._id }, { $set: { active: false }, $inc: { version: 1 } })
        invalidate()
        return {}
      }
    }
    check(typeof branch === 'string' && Object.hasOwn(branches, branch))
    const unit = manager ? str('unit') : null
    if (manager) check(branches[branch].includes(unit), 'Select a unit in your branch')
    check(
      !(await users.findOne({ space, role: 'superadmin', phone: phone() })),
      'This mobile is reserved for the Superadmin',
    )
    if (a === 'add') return create(role, str('name'), phone(), branch, unit)
    const changes = { name: str('name'), phone: phone(), branch, unit }
    if (str('password', true)) {
      const p = password(),
        s = salt()
      Object.assign(changes, { salt: s, hash: await hash(p), ...(await enroll(p)) })
    }
    check(
      (await users.updateOne({ ...where, id: str('id') }, { $set: changes, $inc: { version: 1 } }))
        .matchedCount,
    )
    invalidate()
    return {}
  }
  check(!owner)
  const common = { ...base, id: randomUUID(), branch }
  if (a === 'report') return submitReport({ str, num, check, day, manager, branch, common, u })
  return serial('floor:' + branch, () => floorWrite({ a, b, u, str, num, phone, check, day }))
}
