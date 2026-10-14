import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { FileUp, Download, CheckCircle2, XCircle } from 'lucide-react'
import { t } from '../i18n'
import { exportCSV } from '../utils/exportData'

// Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF)
export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++ } else if (c === '"') q = false; else f += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(f); f = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = '' }
    else f += c
  }
  if (f || row.length) { row.push(f); rows.push(row) }
  return rows.filter(r => r.some(x => x.trim()))
}

const ALIASES = { email: ['email', 'e-mail', 'work email'], role: ['role'], grade: ['grade'], manager_email: ['manager_email', 'manager', 'reports to', 'manager email'], name: ['name', 'employee_name', 'full name'] }

export default function CsvImport({ onDone }) {
  const ref = useRef(null)
  const [rows, setRows] = useState([])
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const read = async (file) => {
    setError(''); setResult(null)
    const data = parseCSV(await file.text())
    if (data.length < 2) { setError('The file needs a header row and at least one person'); return }
    const head = data[0].map(h => h.trim().toLowerCase())
    const col = (k) => head.findIndex(h => ALIASES[k].includes(h))
    if (col('email') < 0) { setError('Missing an "email" column'); return }
    setRows(data.slice(1, 501).map(r => Object.fromEntries(Object.keys(ALIASES).map(k => [k, col(k) >= 0 ? (r[col(k)] || '').trim() : '']))))
  }

  const run = async () => {
    setBusy(true); setError('')
    const { data, error: err } = await supabase.rpc('bulk_invite', { p_rows: rows })
    setBusy(false)
    if (err) { setError(err.message); return }
    setResult(data || []); setRows([]); onDone?.()
  }

  const link = (tok) => `${window.location.origin}/onboarding?invite=${tok}`
  const ok = (result || []).filter(r => r.status === 'invited')

  return (
    <div className="card" style={{ padding: 20 }}>
      <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><FileUp size={16} color="var(--primary)" />{t('Import CSV')}</div>
      <p className="text-muted" style={{ fontSize: 12.5, marginTop: 4 }}>Columns: <code>email</code>, <code>role</code> (employee / manager / finance / admin), <code>grade</code>, <code>manager_email</code>. Up to 500 rows; each person gets an invite.</p>
      <input ref={ref} type="file" accept=".csv,text/csv" hidden onChange={e => { if (e.target.files[0]) read(e.target.files[0]); e.target.value = '' }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-secondary" onClick={() => ref.current?.click()}><FileUp size={14} />Choose CSV</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => exportCSV([{ email: 'person@company.com', role: 'employee', grade: 'E-3', manager_email: 'manager@company.com' }], ['email', 'role', 'grade', 'manager_email'].map(k => ({ label: k, value: r => r[k] })), 'billflow-import-template')}><Download size={13} />Template</button>
      </div>
      {error && <div className="alert alert-error" style={{ marginTop: 10 }}>{error}</div>}
      {rows.length > 0 && <div style={{ marginTop: 12 }}>
        <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
          <table style={{ fontSize: 12.5 }}><thead><tr><th style={{ paddingLeft: 12 }}>{t('Email')}</th><th>{t('Role')}</th><th>{t('Grade')}</th><th>Manager</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td style={{ paddingLeft: 12 }}>{r.email}</td><td>{r.role || 'employee'}</td><td>{r.grade || '—'}</td><td>{r.manager_email || '—'}</td></tr>)}</tbody></table>
        </div>
        <button className="btn btn-primary w-full" style={{ marginTop: 10, justifyContent: 'center' }} disabled={busy} onClick={run}>{busy ? <div className="spinner" /> : `Invite ${rows.length} people`}</button>
      </div>}
      {result && <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
        <div><strong>{ok.length}</strong> invited, <strong>{result.length - ok.length}</strong> skipped. Invite emails are queued (sent once email is configured).</div>
        {result.map((r, i) => <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {r.status === 'invited' ? <CheckCircle2 size={13} color="#059669" /> : <XCircle size={13} color="#E11D48" />}
          <span style={{ fontWeight: 500 }}>{r.email}</span><span className="text-muted">{r.error || ''}</span></div>)}
        {ok.length > 0 && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 6, alignSelf: 'flex-start' }}
          onClick={() => exportCSV(ok, [{ label: 'email', value: r => r.email }, { label: 'invite_link', value: r => link(r.token) }], 'billflow-invite-links')}><Download size={13} />Download invite links</button>}
      </div>}
    </div>
  )
}
