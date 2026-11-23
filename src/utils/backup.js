import { exportXLSX } from './exportData'

export const BACKUP_TABLES = [
  { key: 'organizations', label: 'Organizations' },
  { key: 'profiles', label: 'Users & Profiles' },
  { key: 'travel_policies', label: 'Travel Policies' },
  { key: 'claims', label: 'TA/DA Claims' },
  { key: 'claim_approvals', label: 'Approval Steps' },
  { key: 'claim_edits', label: 'Claim Edits' },
  { key: 'deleted_claims', label: 'Deleted Claims' },
  { key: 'claim_receipts', label: 'Receipt Metadata' },
  { key: 'travel_requests', label: 'Travel Requests' },
  { key: 'cash_advances', label: 'Cash Advances' },
  { key: 'budgets', label: 'Budgets' },
  { key: 'approval_delegations', label: 'Delegations' },
  { key: 'org_invites', label: 'Invites' },
  { key: 'audit_log', label: 'Audit Log' },
]

function timestampSlug() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`
}

/**
 * Downloads a JSON backup snapshot to the user's device.
 */
export function downloadBackupJSON(backupPayload, slugPrefix = 'billflow-platform-backup') {
  const jsonString = JSON.stringify(backupPayload, null, 2)
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${slugPrefix}-${timestampSlug()}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

/**
 * Generates and downloads a multi-sheet Excel (.xlsx) workbook from a backup payload.
 */
export async function downloadBackupExcel(backupPayload, slugPrefix = 'billflow-platform-backup') {
  const data = backupPayload?.data || {}
  const orgMap = {}
  for (const o of data.organizations || []) {
    orgMap[o.id] = o.name || o.slug || o.id
  }

  const sheets = [
    {
      name: 'Summary',
      rows: BACKUP_TABLES.map(t => ({
        table: t.label,
        key: t.key,
        count: Array.isArray(data[t.key]) ? data[t.key].length : (backupPayload?.counts?.[t.key] ?? 0),
        exported_at: backupPayload?.exported_at || new Date().toISOString(),
        scope: backupPayload?.scope || 'All Workspaces',
      })),
      columns: [
        { label: 'Module / Table', value: r => r.table, width: 24 },
        { label: 'Database Table', value: r => r.key, width: 22 },
        { label: 'Record Count', value: r => r.count, width: 14 },
        { label: 'Backup Scope', value: r => r.scope, width: 28 },
        { label: 'Exported At', value: r => r.exported_at, width: 24 },
      ],
    },
    {
      name: 'Organizations',
      rows: data.organizations || [],
      columns: [
        { label: 'ID', value: o => o.id, width: 36 },
        { label: 'Company Name', value: o => o.name, width: 26 },
        { label: 'Slug', value: o => o.slug, width: 18 },
        { label: 'Status', value: o => (o.is_active ? 'Active' : 'Suspended'), width: 12 },
        { label: 'Phone', value: o => o.phone, width: 16 },
        { label: 'Address', value: o => o.address, width: 28 },
        { label: 'Voucher Header', value: o => o.voucher_header, width: 22 },
        { label: 'Created At', value: o => o.created_at, width: 22 },
      ],
    },
    {
      name: 'Users & Profiles',
      rows: data.profiles || [],
      columns: [
        { label: 'User ID', value: p => p.id, width: 36 },
        { label: 'Organization', value: p => orgMap[p.org_id] || (p.is_super_admin ? 'Platform SuperAdmin' : ''), width: 24 },
        { label: 'Full Name', value: p => p.employee_name, width: 22 },
        { label: 'Email', value: p => p.email, width: 26 },
        { label: 'Staff ID', value: p => p.employee_id, width: 14 },
        { label: 'Role', value: p => p.role, width: 12 },
        { label: 'Department', value: p => p.department, width: 16 },
        { label: 'Designation', value: p => p.designation, width: 18 },
        { label: 'Grade', value: p => p.grade, width: 10 },
        { label: 'Phone', value: p => p.phone, width: 16 },
        { label: 'MFS Provider', value: p => p.mfs_provider, width: 14 },
        { label: 'MFS Number', value: p => p.mfs_number, width: 16 },
        { label: 'Active', value: p => (p.is_active !== false ? 'Yes' : 'No'), width: 10 },
      ],
    },
    {
      name: 'Claims',
      rows: data.claims || [],
      columns: [
        { label: 'Claim ID', value: c => c.id, width: 36 },
        { label: 'Organization', value: c => orgMap[c.org_id] || c.org_id, width: 22 },
        { label: 'Claim Date', value: c => c.claim_date, width: 14 },
        { label: 'Employee', value: c => c.employee_name, width: 22 },
        { label: 'Staff ID', value: c => c.employee_id, width: 14 },
        { label: 'Department', value: c => c.department, width: 16 },
        { label: 'Purpose', value: c => c.purpose, width: 30 },
        { label: 'Project', value: c => c.project, width: 16 },
        { label: 'Trip Type', value: c => c.trip_type, width: 12 },
        { label: 'Total KM', value: c => Number(c.total_km || 0), width: 10 },
        { label: 'Mileage (Tk)', value: c => Number(c.mileage_amount || 0), width: 14 },
        { label: 'Meals (Tk)', value: c => Number(c.dinner || 0), width: 14 },
        { label: 'Total Amount (Tk)', value: c => Number(c.total_amount || 0), width: 16 },
        { label: 'Advance (Tk)', value: c => Number(c.advance_bill || 0), width: 14 },
        { label: 'Due Amount (Tk)', value: c => Number(c.due_amount || 0), width: 14 },
        { label: 'Status', value: c => c.status, width: 12 },
        { label: 'Payment Method', value: c => c.payment_method, width: 14 },
        { label: 'Payment Ref', value: c => c.payment_reference, width: 18 },
        { label: 'Paid At', value: c => c.paid_at, width: 20 },
        { label: 'Created At', value: c => c.created_at, width: 20 },
      ],
    },
    {
      name: 'Travel Requests',
      rows: data.travel_requests || [],
      columns: [
        { label: 'Request ID', value: r => r.id, width: 36 },
        { label: 'Organization', value: r => orgMap[r.org_id] || r.org_id, width: 22 },
        { label: 'Destination', value: r => r.destination, width: 20 },
        { label: 'Purpose', value: r => r.purpose, width: 28 },
        { label: 'Trip Type', value: r => r.trip_type, width: 12 },
        { label: 'Start Date', value: r => r.start_date, width: 14 },
        { label: 'End Date', value: r => r.end_date, width: 14 },
        { label: 'Estimated Cost', value: r => Number(r.estimated_cost || 0), width: 16 },
        { label: 'Advance Requested', value: r => Number(r.advance_requested || 0), width: 16 },
        { label: 'Status', value: r => r.status, width: 12 },
        { label: 'Created At', value: r => r.created_at, width: 20 },
      ],
    },
    {
      name: 'Cash Advances',
      rows: data.cash_advances || [],
      columns: [
        { label: 'Advance ID', value: a => a.id, width: 36 },
        { label: 'Organization', value: a => orgMap[a.org_id] || a.org_id, width: 22 },
        { label: 'User ID', value: a => a.user_id, width: 36 },
        { label: 'Amount (Tk)', value: a => Number(a.amount || 0), width: 14 },
        { label: 'Issued On', value: a => a.issued_on, width: 14 },
        { label: 'Method', value: a => a.method, width: 14 },
        { label: 'Reference', value: a => a.reference, width: 18 },
        { label: 'Status', value: a => a.status, width: 14 },
        { label: 'Settled At', value: a => a.settled_at, width: 20 },
      ],
    },
    {
      name: 'Travel Policies',
      rows: data.travel_policies || [],
      columns: [
        { label: 'Policy ID', value: p => p.id, width: 36 },
        { label: 'Organization', value: p => orgMap[p.org_id] || p.org_id, width: 22 },
        { label: 'Name', value: p => p.name, width: 22 },
        { label: 'Grade', value: p => p.grade || 'Any', width: 10 },
        { label: 'Trip Type', value: p => p.trip_type || 'Any', width: 12 },
        { label: 'Breakfast Cap', value: p => Number(p.breakfast_cap || 0), width: 14 },
        { label: 'Lunch Cap', value: p => Number(p.lunch_cap || 0), width: 14 },
        { label: 'Dinner Cap', value: p => Number(p.dinner_cap || 0), width: 14 },
        { label: 'Per Diem Cap', value: p => Number(p.per_diem_cap || 0), width: 14 },
        { label: 'Hotel Cap', value: p => Number(p.hotel_cap || 0), width: 14 },
        { label: 'Per KM Rate', value: p => Number(p.per_km_rate || 0), width: 14 },
        { label: 'Max Claim Total', value: p => Number(p.max_claim_total || 0), width: 16 },
      ],
    },
    {
      name: 'Budgets',
      rows: data.budgets || [],
      columns: [
        { label: 'Budget ID', value: b => b.id, width: 36 },
        { label: 'Organization', value: b => orgMap[b.org_id] || b.org_id, width: 22 },
        { label: 'Month', value: b => b.month, width: 14 },
        { label: 'Department', value: b => b.department || 'Whole Org', width: 18 },
        { label: 'Project', value: b => b.project || 'All Projects', width: 18 },
        { label: 'Amount (Tk)', value: b => Number(b.amount || 0), width: 16 },
      ],
    },
    {
      name: 'Deleted Claims',
      rows: data.deleted_claims || [],
      columns: [
        { label: 'Archive ID', value: d => d.id, width: 36 },
        { label: 'Original Claim ID', value: d => d.original_id, width: 36 },
        { label: 'Organization', value: d => orgMap[d.org_id] || d.org_id, width: 22 },
        { label: 'Employee', value: d => d.employee_name, width: 20 },
        { label: 'Claim Date', value: d => d.claim_date, width: 14 },
        { label: 'Purpose', value: d => d.purpose, width: 28 },
        { label: 'Total Amount', value: d => Number(d.total_amount || 0), width: 16 },
        { label: 'Deleted At', value: d => d.deleted_at, width: 20 },
      ],
    },
  ]

  await exportXLSX(sheets, slugPrefix)
}

/**
 * Validates and summarizes a parsed JSON backup file before restoring.
 */
export function inspectBackupPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup file: root is not a JSON object.')
  }

  const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed
  const hasKnownTable = BACKUP_TABLES.some(t => Array.isArray(data[t.key]))
  if (!hasKnownTable) {
    throw new Error('Unrecognized backup format: no BillFlow tables found in file.')
  }

  const counts = {}
  let totalRecords = 0
  for (const t of BACKUP_TABLES) {
    const n = Array.isArray(data[t.key]) ? data[t.key].length : 0
    counts[t.key] = n
    totalRecords += n
  }

  const orgNames = Array.isArray(data.organizations)
    ? data.organizations.map(o => o.name || o.slug || o.id).filter(Boolean)
    : []

  return {
    schemaVersion: parsed.schema_version || '1.0',
    exportedAt: parsed.exported_at || null,
    exportedBy: parsed.exported_by || 'Unknown',
    scope: parsed.scope || (orgNames.length === 1 ? orgNames[0] : `Workspaces (${orgNames.length})`),
    orgNames,
    counts,
    totalRecords,
    raw: parsed,
  }
}
