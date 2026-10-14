// CSV / Excel export. xlsx (SheetJS) is loaded only when an Excel export is requested.
const stamp = () => new Date().toISOString().slice(0, 10)

function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const cell = (v) => {
  if (v == null) return ''
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  // guard against spreadsheet formula injection
  return /^[=+\-@\t\r]/.test(s) && isNaN(Number(s)) ? "'" + s : s
}

export function toCSV(rows, columns) {
  const esc = (s) => /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const head = columns.map(c => esc(c.label)).join(',')
  const body = rows.map(r => columns.map(c => esc(cell(c.value(r)))).join(','))
  return [head, ...body].join('\r\n')
}

export function exportCSV(rows, columns, base) {
  download(new Blob(['\uFEFF' + toCSV(rows, columns)], { type: 'text/csv;charset=utf-8' }), `${base}-${stamp()}.csv`)
}

// sheets: [{ name, rows, columns }]
export async function exportXLSX(sheets, base) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  for (const s of sheets) {
    const aoa = [s.columns.map(c => c.label), ...s.rows.map(r => s.columns.map(c => {
      const v = c.value(r); return typeof v === 'number' ? v : cell(v)
    }))]
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    ws['!cols'] = s.columns.map(c => ({ wch: c.width || Math.max(10, c.label.length + 2) }))
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31))
  }
  XLSX.writeFile(wb, `${base}-${stamp()}.xlsx`)
}

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0 }
const flags = (c) => [...(c.fraud_flags || []), ...(c.policy_flags || [])].map(f => f.message).join('; ')

export const CLAIM_COLUMNS = [
  { label: 'Claim date', value: c => c.claim_date, width: 12 },
  { label: 'Employee', value: c => c.employee_name, width: 20 },
  { label: 'Staff ID', value: c => c.employee_id },
  { label: 'Department', value: c => c.department, width: 14 },
  { label: 'Project', value: c => c.project },
  { label: 'Purpose', value: c => c.purpose, width: 32 },
  { label: 'Trip type', value: c => c.trip_type },
  { label: 'Legs', value: c => (c.itinerary || []).length },
  { label: 'Transport', value: c => (c.itinerary || []).reduce((s, l) => s + num(l.amount), 0) },
  { label: 'Meals', value: c => num(c.dinner) },
  { label: 'Extra costs', value: c => (c.extra_costs || []).reduce((s, l) => s + num(l.amount), 0) },
  { label: 'Km', value: c => num(c.total_km) },
  { label: 'Mileage', value: c => num(c.mileage_amount) },
  { label: 'Total', value: c => num(c.total_amount) },
  { label: 'Advance', value: c => num(c.advance_bill) },
  { label: 'Due', value: c => num(c.due_amount) },
  { label: 'Status', value: c => c.status },
  { label: 'Flags', value: flags, width: 40 },
  { label: 'Submitted', value: c => c.created_at?.slice(0, 16).replace('T', ' ') },
]
