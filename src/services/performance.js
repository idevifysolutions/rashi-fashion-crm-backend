// Absolute thresholds keep grades stable across changes in team size.
export const weights = { experience: 25, engagements: 15, tasks: 10, purchases: 10, sales: 20, profit: 20 }
const targets = {
  experience: 6,
  engagements: 100,
  tasks: 100,
  purchases: 50,
  sales: 1000000,
  profit: 200000,
}
export function yearsAt(person, today) {
  const start = person.since || today
  const anniversaries =
    Number(today.slice(0, 4)) - Number(start.slice(0, 4)) - (today.slice(5) < start.slice(5) ? 1 : 0)
  return (person.years || 0) + Math.max(0, anniversaries)
}
export function profiles(people, rows, today) {
  const map = new Map(
    people.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        phone: p.phone,
        age: p.age,
        unit: p.unit,
        expertise: p.expertise || '',
        since: p.since,
        years: yearsAt(p, today),
        experience: yearsAt(p, today),
        engagements: 0,
        tasks: 0,
        purchases: 0,
        sales: 0,
        profit: 0,
        categories: {},
        manual: !!p.busySince,
        busySince: p.busySince,
        freeSince: p.freeSince || p.created,
      },
    ]),
  )
  for (const v of rows) {
    const p = map.get(v.staff)
    if (!p) continue
    p.engagements++
    if (v.status === 'Serving') {
      p.busySince = v.assigned || v.created
      p.visit = v.id
    }
    if (v.released || v.closed) p.tasks++
    if (v.status === 'Purchased') {
      p.purchases++
      p.sales += v.sales || 0
      p.profit += v.profit || 0
      if (Object.hasOwn(p.categories, v.category)) p.categories[v.category]++
      else Object.defineProperty(p.categories, v.category, { value: 1, writable: true, enumerable: true })
    }
    const end = v.released || v.closed
    if (end && (!p.freeSince || end > p.freeSince)) p.freeSince = end
  }
  for (const p of map.values()) {
    p.score = Math.round(
      Object.keys(weights).reduce(
        (sum, k) => sum + weights[k] * Math.max(0, Math.min(1, p[k] / targets[k])),
        0,
      ),
    )
    p.grade = p.score >= 70 ? 'A' : p.score >= 35 ? 'B' : 'C'
  }
  return [...map.values()]
}
export function recommend(visit, team) {
  const target =
    visit.budget == null ? null : visit.budget >= 50000 ? 'A' : visit.budget >= 15000 ? 'B' : 'C'
  const eligible = team
    .filter((p) => p.unit === visit.unit && !p.busySince)
    .map((p) => {
      const distance = target ? Math.abs(p.grade.charCodeAt(0) - target.charCodeAt(0)) : 0
      const expert = !!visit.category && p.expertise === visit.category
      const wins = Number(p.categories?.[visit.category]) || 0
      const since = p.freeSince ? new Date(p.freeSince).getTime() : NaN
      return {
        id: p.id,
        expert,
        wins,
        since: Number.isFinite(since) ? since : Infinity,
        fit: -distance * 60 + (expert ? 28 : 0),
        performance: Math.min(10, wins * 2) + p.score / 15,
      }
    })
  if (!eligible.length) return null
  // Compare wait times among the closest grade and category matches.
  // Relative gaps stay constant between changes in availability.
  const fit = Math.max(...eligible.map((p) => p.fit))
  const pool = eligible.filter((p) => p.fit === fit)
  const oldest = Math.min(...pool.map((p) => p.since))
  for (const p of pool) {
    const gap = Number.isFinite(oldest) ? p.since - oldest : 0
    p.rank = p.performance + Math.max(0, 18 - gap / 100000)
  }
  pool.sort((a, b) => b.rank - a.rank || a.since - b.since || a.id.localeCompare(b.id))
  const { id, expert, wins, since } = pool[0]
  return {
    id,
    target,
    expert,
    wins,
    longestFree:
      Number.isFinite(oldest) &&
      since === oldest &&
      pool.some((p) => Number.isFinite(p.since) && p.since > oldest),
  }
}
