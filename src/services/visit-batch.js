import { visits, users } from '../config/db.js'
import { yearsAt } from './performance.js'

// Coalesce concurrent unit reads only. Route every record by the full scope.
const key = ({ space, branch, unit }) => JSON.stringify([space, branch, unit])
const projection = {
  _id: 0,
  space: 1,
  branch: 1,
  id: 1,
  unit: 1,
  name: 1,
  phone: 1,
  category: 1,
  shop: 1,
  address: 1,
  area: 1,
  source: 1,
  purposes: 1,
  special: 1,
  budget: 1,
  staff: 1,
  agent: 1,
  created: 1,
  assigned: 1,
  released: 1,
  closed: 1,
  agentInfo: 1,
}
let pending = []
export function deskVisits(scope, today) {
  return new Promise((resolve, reject) => {
    pending.push({ scope, today, resolve, reject })
    if (pending.length === 1) setTimeout(flush, 3)
  })
}
async function flush() {
  const jobs = pending
  pending = []
  for (let i = 0; i < jobs.length; i += 128) void read(jobs.slice(i, i + 128))
}
async function read(jobs) {
  try {
    const groups = new Map()
    for (const { scope } of jobs) {
      const id = JSON.stringify([scope.space, scope.branch])
      if (!groups.has(id)) groups.set(id, { space: scope.space, branch: scope.branch, unit: { $in: [] } })
      groups.get(id).unit.$in.push(scope.unit)
    }
    const rows = await visits.find({ $or: [...groups.values()] }, { projection }).toArray()
    const ids = [...new Set(rows.map((v) => v.staff).filter(Boolean))]
    const people = ids.length
      ? await users
          .find(
            {
              space: { $in: [...new Set(jobs.map((j) => j.scope.space))] },
              id: { $in: ids },
              role: 'salesperson',
              active: true,
            },
            {
              projection: {
                space: 1,
                branch: 1,
                unit: 1,
                id: 1,
                name: 1,
                years: 1,
                since: 1,
                phone: 1,
                expertise: 1,
              },
            },
          )
          .toArray()
      : []
    const staff = new Map(people.map((p) => [key(p) + p.id, p]))
    const grouped = new Map()
    for (const v of rows) {
      const k = key(v)
      if (!grouped.has(k)) grouped.set(k, [])
      grouped.get(k).push(v)
    }
    for (const { scope, today, resolve } of jobs) {
      const k = key(scope)
      const list = (grouped.get(k) || [])
        .sort((a, b) => b.created - a.created)
        .map(({ space, branch, ...v }) => {
          const person = staff.get(k + v.staff)
          const p = person || v.agentInfo
          v.agentInfo = p
            ? {
                name: p.name,
                years: person ? yearsAt(p, today) : p.years,
                phone: p.phone,
                expertise: p.expertise,
              }
            : null
          v.status = v.closed ? 'Complete' : v.released ? 'Released' : v.staff ? 'Serving' : 'Waiting'
          return v
        })
      resolve({ visits: list })
    }
  } catch (error) {
    for (const j of jobs) j.reject(error)
  }
}
