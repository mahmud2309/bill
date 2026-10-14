// BDT formatting with South-Asian (lakh/crore) digit grouping: ৳ 1,86,400.00
const cache = {}
const fmt = (d) => (cache[d] ||= new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }))

export function formatBDT(value, decimals = 2) {
  const n = parseFloat(value)
  return `৳ ${fmt(decimals).format(Number.isFinite(n) ? n : 0)}`
}

export function formatDate(d) {
  if (!d) return '—'
  const dt = new Date(d)
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}
