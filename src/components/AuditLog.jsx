import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { AlertCircle, Search } from 'lucide-react'
import { t } from '../i18n'
import { exportCSV } from '../utils/exportData'

const TABLES = ['claims', 'claim_approvals', 'profiles', 'organizations', 'travel_policies', 'org_invites', 'approval_delegations', 'travel_requests', 'cash_advances', 'claim_receipts', 'budgets']
const PAGE = 50
const ACTION = { insert: 'badge-success', update: 'badge-info', delete: 'badge-danger' }
const short = (v) => { const s = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '∅'); return s.length > 60 ? s.slice(0, 57) + '…' : s }

function Changes({ row }) {
  const entries = Object.entries(row.changes || {})
  if (row.action !== 'update') return <span className="text-muted" style={{ fontSize: 12 }}>{entries.length} fields · {short(row.changes?.purpose || row.changes?.email || row.changes?.name || row.changes?.status || '')}</span>
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12 }}>
    {entries.slice(0, 4).map(([k, v]) => <div key={k}><code style={{ color: 'var(--primary)' }}>{k}</code>: <span className="text-muted" style={{ textDecoration: 'line-through' }}>{short(v.old)}</span> → <span>{short(v.new)}</span></div>)}
    {entries.length > 4 && <span className="text-muted">+{entries.length - 4} more</span>}
  </div>
}

export default function AuditLog() {
  const [rows, setRows] = useState([])
  const [page, setPage] = useState(0)
  const [table, setTable] = useState('')
  const [who, setWho] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true); setError('')
    let q = supabase.from('audit_log').select('*').order('at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
    if (table) q = q.eq('table_name', table)
    if (who.trim()) q = q.ilike('actor_email', `%${who.trim()}%`)
    const { data, error: e } = await q
    if (e) setError(e.message)
    setRows(data || []); setLoading(false)
  }
  useEffect(() => { load() }, [page, table])

  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div><h1 className="page-title">{t('Audit log')}</h1><p className="page-sub">Every change to claims, approvals, members, policies, advances and settings — who, when and what changed.</p></div>
        <button className="btn btn-secondary" onClick={() => exportCSV(rows, [{ label: 'At', value: r => r.at }, { label: 'Actor', value: r => r.actor_email }, { label: 'Table', value: r => r.table_name }, { label: 'Action', value: r => r.action }, { label: 'Row', value: r => r.row_id }, { label: 'Changes', value: r => r.changes }], 'billflow-audit')}>{t('Export CSV')}</button>
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}
      <div className="card" style={{ overflow: 'hidden' }}>
        <form className="card-head" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); setPage(0); load() }}>
          <select className="form-select" style={{ minWidth: 140, flex: '1 1 180px', height: 34 }} value={table} onChange={e => { setPage(0); setTable(e.target.value) }} aria-label={t('Table')}>
            <option value="">{t('All')}</option>{TABLES.map(x => <option key={x} value={x}>{x}</option>)}
          </select>
          <div style={{ position: 'relative', minWidth: 180, flex: '1 1 200px' }}><Search size={13} style={{ position: 'absolute', left: 9, top: 11, color: 'var(--text-muted)' }} />
            <input className="form-input" style={{ paddingLeft: 28, height: 34, width: '100%' }} placeholder="Filter by email" value={who} onChange={e => setWho(e.target.value)} /></div>
          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            <button type="button" className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>{t('Previous')}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={rows.length < PAGE} onClick={() => setPage(p => p + 1)}>{t('Next')}</button>
          </div>
        </form>
        {loading ? <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th style={{ paddingLeft: 20 }}>{t('When')}</th><th>{t('Who')}</th><th>{t('Table')}</th><th>{t('Action')}</th><th>{t('Changes')}</th></tr></thead>
              <tbody>
                {rows.map(r => <tr key={r.id}>
                  <td style={{ paddingLeft: 20, whiteSpace: 'nowrap', fontSize: 12.5 }}>{new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td style={{ fontSize: 12.5 }}>{r.actor_email || <span className="text-muted">system</span>}</td>
                  <td><code style={{ fontSize: 12 }}>{r.table_name}</code></td>
                  <td><span className={`badge ${ACTION[r.action]}`}>{r.action}</span></td>
                  <td style={{ maxWidth: 520 }}><Changes row={r} /></td>
                </tr>)}
                {rows.length === 0 && <tr><td colSpan={5} style={{ padding: 30, textAlign: 'center' }} className="text-muted">{t('No entries')}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div></div>
  )
}
