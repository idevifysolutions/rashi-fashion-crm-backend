import { users, reports, registry, branches } from '../config/db.js'
import { floor } from '../services/operations.js'
import { revision, shared } from '../services/updates.js'
const projection = {
  _id: 0,
  hash: 0,
  salt: 0,
  browserVerifier: 0,
  browserSalt: 0,
  version: 0,
  space: 0,
  expires: 0,
}
export async function dashboard(u, { space, str, b, day }) {
  const owner = u.role === 'superadmin',
    manager = u.role === 'admin',
    branch = u.branch
  const after = str('after', true),
    lookup = str('lookup', true).toLowerCase()
  const rev = revision(u) + JSON.stringify([after, lookup])
  if (b.revision === rev) return { unchanged: true }
  const payload = await shared(rev, async () => {
    const people =
      owner || manager
        ? await users
            .find(
              {
                space,
                active: true,
                ...(owner
                  ? { role: 'admin', branch: { $ne: 'Online' } }
                  : { branch, role: 'enduser', unit: { $type: 'string' } }),
                ...(lookup ? { login: lookup } : after ? { login: { $gt: after } } : {}),
              },
              { projection },
            )
            .sort({ login: 1 })
            .limit(201)
            .toArray()
        : []
    const more = people.length > 200
    if (more) people.pop()
    const profile = owner
      ? await users.findOne({ space, id: u.id }, { projection: { _id: 0, phone: 1, login: 1 } })
      : {}
    const today = day()
    const todaySales = manager
      ? await reports
          .find({ space, branch, day: today }, { projection: { _id: 0, unit: 1, sales: 1, gp: 1 } })
          .toArray()
      : undefined
    const photos = owner
      ? Object.fromEntries(
          (await registry.find({ name: { $ne: 'Online' }, photos: { $exists: true } }).toArray()).flatMap(
            (r) => Object.entries(r.photos).map(([unit, url]) => [JSON.stringify([r.name, unit]), url]),
          ),
        )
      : undefined
    return {
      revision: rev,
      u: { ...profile, name: u.name, role: u.role, branch: u.branch, unit: u.unit, id: u.id },
      photos,
      today,
      branches: owner ? branches : { [branch]: manager ? branches[branch] : [u.unit] },
      people,
      more,
      after,
      lookup,
      reports: owner
        ? await reports
            .find({ space, branch: { $ne: 'Online' } }, { projection })
            .sort({ day: -1 })
            .toArray()
        : [],
      managedBranches: owner
        ? await users.distinct('branch', { space, role: 'admin', active: true, branch: { $ne: 'Online' } })
        : undefined,
      todaySales,
      submitted: todaySales?.map((row) => row.unit) || [],
      ...(owner ? { visits: [] } : await floor(u, day(), rev)),
    }
  })
  return payload
}
