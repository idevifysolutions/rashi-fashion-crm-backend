import { deskVisits } from './visit-batch.js'
import { users, visits, branches, registry, Visit, User, Branch } from '../config/db.js'
import { changed, shared } from './updates.js'
import { profiles, recommend, weights } from './performance.js'
import { randomUUID } from 'node:crypto'
const queues = new Map()
// Serialize floor mutations per branch within the single API process.
export async function serial(key, work) {
  const next = (queues.get(key) || Promise.resolve()).catch(() => {}).then(work)
  queues.set(key, next)
  try {
    return await next
  } finally {
    if (queues.get(key) === next) queues.delete(key)
  }
}
export async function expand({ a, str, check, photo }) {
  const branch = str('branch'),
    unit = str('unit')
  for (const name of [branch, unit])
    check(
      name.length <= 60 &&
        !/[.$\u0000-\u001f]/.test(name) &&
        !(name in Object.prototype) &&
        name.toLowerCase() !== 'overall',
      'Choose a different name',
    )
  const same = (x, y) => x.normalize('NFKC').toLowerCase() === y.normalize('NFKC').toLowerCase()
  check(
    typeof photo === 'string' &&
      photo.length < 44000 &&
      (!photo || /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)),
    'Choose a smaller photo',
  )
  if (a === 'branch') {
    check(!same(branch, 'Online'), 'Choose a different branch name')
    check(!Object.keys(branches).some((x) => same(x, branch)), 'Branch already exists')
    await Branch.create({
      _id: branch,
      name: branch,
      units: [unit],
      photos: photo ? { [unit]: photo } : {},
    })
    branches[branch] = [unit]
  } else {
    check(Object.hasOwn(branches, branch), 'Select an existing branch')
    check(!branches[branch].some((x) => same(x, unit)), 'Unit already exists')
    check(
      (
        await registry.updateOne(
          { _id: branch },
          { $addToSet: { units: unit }, ...(photo ? { $set: { ['photos.' + unit]: photo } } : {}) },
        )
      ).modifiedCount,
      'Unit already exists',
    )
    branches[branch] = [...branches[branch], unit]
  }
  changed('owner', 'branch:' + branch)
  return {}
}
const staffType = { $or: [{ role: 'salesperson' }, { role: 'enduser', unit: { $exists: false } }] }
const visible = {
  _id: 0,
  hash: 0,
  salt: 0,
  browserSalt: 0,
  browserVerifier: 0,
  space: 0,
  version: 0,
  expires: 0,
}
export async function floor(u, today, rev) {
  const { branch, space, unit } = u,
    manager = u.role === 'admin'
  const scope = { space, branch, ...(manager ? {} : { unit }) }
  const staff = { ...scope, active: true, ...staffType }
  const cacheKey = JSON.stringify(['floor', space, branch, manager ? null : unit, today, rev.split(':')[5]])
  return shared(cacheKey, async () => {
    if (!manager) return deskVisits(scope, today)
    const [rows, people] = await Promise.all([
      visits.find(scope, { projection: visible }).sort({ created: -1 }).toArray(),
      users
        .find(staff, {
          projection: {
            id: 1,
            name: 1,
            phone: 1,
            age: 1,
            unit: 1,
            years: 1,
            since: 1,
            expertise: 1,
            created: 1,
            freeSince: 1,
            busySince: 1,
          },
        })
        .toArray(),
    ])
    const team = profiles(people, rows, today)
    for (const row of rows) if (row.status === 'Waiting') row.suggestion = recommend(row, team)
    return { visits: rows, team, weights }
  })
}
export async function floorWrite({ a, b, u, str, num, phone, check, day }) {
  const { space, branch } = u,
    manager = u.role === 'admin',
    now = new Date()
  const scope = { space, branch, ...(manager ? {} : { unit: u.unit }) }
  const staff = { space, branch, active: true, ...staffType }
  function selectedUnit() {
    const unit = manager ? str('unit') : u.unit
    check(branches[branch].includes(unit) && (!b.unit || b.unit === unit), 'Invalid unit')
    return unit
  }
  if (a === 'salesperson') {
    const unit = selectedUnit(),
      years = num('years', 80)
    const age = str('age', true) ? num('age', 100, 1) : null
    check(Number.isInteger(years) && (!age || Number.isInteger(age)), 'Use whole years')
    const info = { name: str('name'), phone: phone(true), unit, expertise: str('expertise', true), age }
    if (b.id) {
      const current = await users.findOne({ ...staff, id: str('id') })
      check(current)
      if (current.unit !== unit)
        check(
          !current.busySince && !(await visits.findOne({ space, staff: current.id, status: 'Serving' })),
          'Release salesperson first',
        )
      const adjusted = profiles([current], [], day())[0].years
      if (!current.since || adjusted !== years) Object.assign(info, { years, since: day() })
      await users.updateOne(
        { _id: current._id },
        {
          $set: { ...info, role: 'salesperson' },
          $inc: { version: 1 },
          $unset: { hash: '', salt: '', browserSalt: '', browserVerifier: '' },
        },
      )
    } else {
      const id = randomUUID()
      await User.create({
        id,
        space,
        branch,
        role: 'salesperson',
        login: 'profile-' + id,
        active: true,
        ...info,
        years,
        since: day(),
        created: now,
        version: 0,
      })
    }
  } else if (a === 'removeSalesperson' || a === 'availability') {
    const id = str('id'),
      p = await users.findOne({ ...staff, id })
    check(p)
    check(!(await visits.findOne({ space, staff: id, status: 'Serving' })), 'Complete service first')
    if (a === 'removeSalesperson')
      await users.updateOne({ _id: p._id }, { $set: { active: false }, $inc: { version: 1 } })
    else {
      check(['busy', 'free'].includes(b.mode))
      if (!!p.busySince === (b.mode === 'busy')) return {}
      await users.updateOne(
        { _id: p._id },
        b.mode === 'busy'
          ? { $set: { busySince: now } }
          : { $unset: { busySince: '' }, $set: { freeSince: now } },
      )
    }
  } else if (a === 'intake' || a === 'requirement') {
    const purposes = ['New Shop', 'Old Shop', 'Marriage'].filter((_, i) => b['purpose' + i] === 'on')
    const fields = {
      name: str('name'),
      phone: phone(),
      category: str('category'),
      budget: str('budget', true) ? num('budget') : null,
      shop: str('shop', true),
      address: str('address', true),
      area: str('area', true),
      source: str('source', true),
      special: str('special', true),
      purposes,
    }
    if (a === 'intake')
      await Visit.create({
        space,
        branch,
        unit: selectedUnit(),
        id: randomUUID(),
        ...fields,
        enteredBy: u.name,
        staff: null,
        agent: '',
        created: now,
        closed: null,
        status: 'Waiting',
      })
    else
      check(
        (await visits.updateOne({ ...scope, id: str('id'), closed: null }, { $set: fields })).matchedCount,
      )
  } else if (a === 'assign') {
    const id = str('id'),
      visit = await visits.findOne({ ...scope, id, status: 'Waiting' })
    check(visit, 'Visit already assigned')
    const unit = visit.unit || selectedUnit()
    const p = await users.findOne({ ...staff, id: str('staff'), unit, busySince: null })
    check(p, 'Select an available salesperson in this unit')
    const agentInfo = {
      name: p.name,
      phone: p.phone,
      expertise: p.expertise,
      years: profiles([p], [], day())[0].years,
    }
    check(
      (
        await visits.updateOne(
          { ...scope, id, status: 'Waiting' },
          {
            $set: {
              unit,
              staff: p.id,
              agent: p.name,
              agentInfo,
              status: 'Serving',
              assigned: now,
              assignedBy: u.name,
            },
          },
        )
      ).matchedCount,
    )
  } else if (a === 'release') {
    check(
      (
        await visits.updateOne(
          { ...scope, id: str('id'), status: 'Serving', closed: null },
          { $set: { status: 'Released', released: now, releasedBy: u.name } },
        )
      ).matchedCount,
      'Already free',
    )
  } else if (a === 'finish') {
    const status = str('status')
    check(['Purchased', 'Left without buying'].includes(status))
    const where = { ...scope, id: str('id'), closed: null }
    const visit = await visits.findOne(where)
    check(visit, 'Feedback already submitted')
    const outcome = {
      status,
      reason: str('reason', status === 'Purchased'),
      notes: str('notes', true),
      feedback: str('feedback', true),
      closed: now,
      feedbackBy: u.name,
      feedbackRole: u.role,
    }
    if (visit.status === 'Serving') Object.assign(outcome, { released: now, releasedBy: u.name })
    if (manager && status === 'Purchased' && str('sales', true)) {
      outcome.sales = num('sales')
      outcome.profit = num('profit', outcome.sales, -1e10)
    }
    check((await visits.updateOne(where, { $set: outcome })).matchedCount, 'Feedback already submitted')
  } else if (a === 'sale') {
    const sales = num('sales'),
      profit = num('profit', sales, -1e10)
    check(
      (
        await visits.updateOne(
          { ...scope, id: str('id'), status: 'Purchased' },
          { $set: { sales, profit, saleBy: u.name } },
        )
      ).matchedCount,
    )
  } else check(false)
  changed('branch:' + branch)
  return {}
}
