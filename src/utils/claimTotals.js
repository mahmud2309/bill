// Shared claim math. Server recalculates totals too (see supabase/migrations/001).
export const toNum = (v) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : 0
}

export const round2 = (n) => Math.round((toNum(n) + Number.EPSILON) * 100) / 100

export function computeClaimTotals({ rows = [], meals = {}, extraCosts = [], advanceBill = 0, km = 0, rate = 0 }) {
  const tripTotal  = round2(rows.reduce((s, r) => s + toNum(r.amount), 0))
  const mealTotal  = round2(Object.values(meals).reduce((s, m) => s + (m?.selected ? toNum(m.amount) : 0), 0))
  const extraTotal = round2(extraCosts.reduce((s, c) => s + toNum(c.amount), 0))
  const mileage    = round2(toNum(km) * toNum(rate))
  const totalBill  = round2(tripTotal + mealTotal + extraTotal + mileage)
  const advanceAmt = round2(advanceBill)
  const due        = round2(totalBill - advanceAmt)
  return { tripTotal, mealTotal, extraTotal, mileage, totalBill, advanceAmt, due }
}
