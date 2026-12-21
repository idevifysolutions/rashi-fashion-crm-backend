import { Report, branches } from '../config/db.js'
import { changed } from '../services/updates.js'
export async function submitReport({ str, num, check, day, manager, branch, common, u }) {
  const date = str('day'),
    unit = str('unit'),
    sales = num('sales'),
    gp = num('gp', sales, -1e10),
    cash = num('cash'),
    upi = num('upi'),
    card = num('card')
  check(
    manager &&
      branches[branch].includes(unit) &&
      /^\d{4}-\d\d-\d\d$/.test(date) &&
      date <= day() &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().startsWith(date),
  )
  function count(key) {
    if (!str(key, true)) return null
    const value = num(key)
    check(Number.isInteger(value), 'Enter a whole number for ' + key)
    return value
  }
  const daily = {
    bills: count('bills'),
    returns: count('returns'),
    customers: count('customers'),
    returnReason: str('returnReason', true),
    good: str('good', true),
    bad: str('bad', true),
  }
  await Report.create({
    ...common,
    ...daily,
    submittedAt: new Date(),
    unit,
    day: date,
    sales,
    gp,
    foot: num('foot', 100),
    cash,
    upi,
    card,
    bank: str('bank', !(upi + card)),
    author: u.name,
    authorId: u.id,
  })
  changed('owner', 'branch:' + branch)
  return {}
}
