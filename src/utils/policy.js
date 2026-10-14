// Client-side preview of the server policy engine (supabase/migrations/004).
// The database is the source of truth; this only shows warnings while typing.
import { toNum, round2 } from './claimTotals'

export function matchPolicy(policies, { grade, cityTier, tripType }) {
  const score = (p) => (p.grade ? 4 : 0) + (p.city_tier ? 2 : 0) + (p.trip_type ? 1 : 0)
  return (policies || [])
    .filter(p => p.active
      && (!p.grade || p.grade === grade)
      && (!p.city_tier || Number(p.city_tier) === Number(cityTier))
      && (!p.trip_type || p.trip_type === tripType))
    .sort((a, b) => score(b) - score(a) || new Date(a.created_at) - new Date(b.created_at))[0] || null
}

export function evaluatePolicy(policy, { rows = [], meals = {}, extraCosts = [], totalBill = 0, km = 0, rate = 0 }) {
  if (!policy) return []
  const flags = []
  const days = Math.max(1, new Set(rows.map(r => r.date).filter(Boolean)).size)
  let mealSum = 0
  for (const m of ['Breakfast', 'Lunch', 'Dinner']) {
    if (!meals[m]?.selected) continue
    const amt = toNum(meals[m].amount); mealSum += amt
    const cap = policy[`${m.toLowerCase()}_cap`]
    if (cap != null && amt > cap * days) flags.push({ code: 'meal_cap', severity: 'warning', message: `${m} ৳${amt} exceeds cap ৳${cap * days}`, over: round2(amt - cap * days) })
  }
  if (policy.per_diem_cap != null && mealSum > policy.per_diem_cap * days) flags.push({ code: 'per_diem', severity: 'warning', message: `Meals ৳${mealSum} exceed per-diem ৳${policy.per_diem_cap * days} for ${days} day(s)`, over: round2(mealSum - policy.per_diem_cap * days) })
  const hotel = extraCosts.filter(c => /hotel/i.test(c.name || '')).reduce((s, c) => s + toNum(c.amount), 0)
  if (policy.hotel_cap != null && hotel > policy.hotel_cap * days) flags.push({ code: 'hotel_cap', severity: 'violation', message: `Hotel ৳${hotel} exceeds cap ৳${policy.hotel_cap * days}`, over: round2(hotel - policy.hotel_cap * days) })
  if (policy.per_km_rate != null && toNum(km) > 0 && toNum(rate) > policy.per_km_rate) flags.push({ code: 'km_rate', severity: 'warning', message: `Mileage rate ৳${toNum(rate)}/km above policy ৳${policy.per_km_rate}/km`, over: round2((toNum(rate) - policy.per_km_rate) * toNum(km)) })
  if (policy.max_claim_total != null && totalBill > policy.max_claim_total) flags.push({ code: 'max_total', severity: 'violation', message: `Total ৳${totalBill} exceeds claim limit ৳${policy.max_claim_total}`, over: round2(totalBill - policy.max_claim_total) })
  return flags
}
