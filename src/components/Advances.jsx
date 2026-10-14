import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { Plus, AlertCircle, Wallet, Ban } from 'lucide-react'
import { formatBDT, formatDate } from '../utils/format'

const METHODS = { cash: 'Cash', bank_transfer: 'Bank transfer', cheque: 'Cheque', other: 'Other' }
const STATUS = { outstanding: 'badge-warning', settled: 'badge-success', void: 'badge-default' }

// Cash advance RECORDS. BillFlow does not move money: finance records an advance
// it already handed out; it is deducted from and settled by the linked claim.
export default function Advances() {
  const { user, org, isFinance } = useAuth()
  const [list, setList] = useState([])
  const [members, setMembers] = useState([])
  const [requests, setRequests] = useState([])
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    let q = supabase.from('cash_advances').select('*').order('issued_on', { ascending: false })
    if (!isFinance) q = q.eq('user_id', user.id)
    const [a, m, r] = await Promise.all([
      q,
      isFinance ? supabase.from('profiles').select('id, employee_name, email').eq('org_id', org.id) : Promise.resolve({ data: [] }),
      isFinance ? supabase.from('travel_requests').select('id, user_id, destination, start_date, advance_requested').eq('status', 'approved') : Promise.resolve({ data: [] }),
    ])
    if (a.error) setError(a.error.message)
    setList(a.data || []); setMembers(m.data || []); setRequests(r.data || [])
    setLoading(false)
  }
  useEffect(() => { if (org) load() }, [org?.id, isFinance])

  const nameOf = (id) => { const p = members.find(x => x.id === id); return p ? (p.employee_name || p.email) : (id === user.id ? 'You' : '—') }
  const outstanding = list.filter(a => a.status === 'outstanding').reduce((s, a) => s + Number(a.amount), 0)

  const save = async (e) => {
    e.preventDefault(); setError('')
    const { error: err } = await supabase.from('cash_advances').insert({
      org_id: org.id, user_id: form.user_id, request_id: form.request_id || null, amount: Number(form.amount),
      issued_on: form.issued_on, method: form.method, reference: form.reference || null, note: form.note || null, recorded_by: user.id,
    })
    if (err) { setError(err.message); return }
    setForm(null); load()
  }
  const voidIt = async (id) => {
    const { error: err } = await supabase.from('cash_advances').update({ status: 'void' }).eq('id', id)
    if (err) setError(err.message); else load()
  }
  const f = (k) => ({ value: form[k], onChange: e => setForm({ ...form, [k]: e.target.value }) })

  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Cash advances')}</h1>
          <p className="page-sub">Record-keeping only — no payments are made through BillFlow. An advance is deducted from the claim it is linked to and marked settled when that claim is paid.</p>
        </div>
        {isFinance && !form && <button className="btn btn-primary" onClick={() => setForm({ user_id: '', request_id: '', amount: '', issued_on: new Date().toISOString().slice(0, 10), method: 'cash', reference: '', note: '' })}><Plus size={15} />{t('Record advance')}</button>}
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}

      <div className="grid-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 16, marginBottom: 20 }}>
        {[['Outstanding', formatBDT(outstanding, 0)], ['Open advances', list.filter(a => a.status === 'outstanding').length], ['Settled', list.filter(a => a.status === 'settled').length]].map(([l, v]) => (
          <div key={l} className="card" style={{ padding: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
            <div className="icon-tile tone-slate"><Wallet size={16} /></div>
            <div><div className="text-muted" style={{ fontSize: 12 }}>{l}</div><div className="tabular" style={{ fontSize: 18, fontWeight: 600 }}>{loading ? '—' : v}</div></div>
          </div>
        ))}
      </div>

      {form && (
        <form className="card" style={{ padding: 20, marginBottom: 20 }} onSubmit={save}>
          <div className="grid-2" style={{ gap: 12 }}>
            <label className="form-label">{t('Employee')}<select className="form-select" required {...f('user_id')}><option value="">Choose…</option>{members.map(m => <option key={m.id} value={m.id}>{m.employee_name || m.email}</option>)}</select></label>
            <label className="form-label">Approved trip (optional)<select className="form-select" {...f('request_id')}><option value="">—</option>{requests.filter(r => !form.user_id || r.user_id === form.user_id).map(r => <option key={r.id} value={r.id}>{r.destination} · {formatDate(r.start_date)}{Number(r.advance_requested) ? ` · asked ${formatBDT(r.advance_requested)}` : ''}</option>)}</select></label>
            <label className="form-label">Amount (৳)<input className="form-input" type="number" min="1" required {...f('amount')} /></label>
            <label className="form-label">{t('Issued on')}<input className="form-input" type="date" required {...f('issued_on')} /></label>
            <label className="form-label">Handed over as<select className="form-select" {...f('method')}>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="form-label">{t('Reference')}<input className="form-input" {...f('reference')} placeholder="Voucher no." /></label>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>{t('Cancel')}</button>
            <button className="btn btn-primary">{t('Save record')}</button>
          </div>
        </form>
      )}

      <div className="card" style={{ overflow: 'hidden' }}>
        {loading ? <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : list.length === 0 ? (
          <div style={{ padding: 56, textAlign: 'center' }}><p style={{ fontWeight: 600 }}>{t('No advances recorded')}</p></div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr>{isFinance && <th style={{ paddingLeft: 20 }}>{t('Employee')}</th>}<th style={!isFinance ? { paddingLeft: 20 } : undefined}>{t('Issued')}</th><th>{t('Method')}</th><th>{t('Reference')}</th><th style={{ textAlign: 'right' }}>{t('Amount')}</th><th>{t('Status')}</th><th style={{ paddingRight: 20 }} /></tr></thead>
              <tbody>
                {list.map(a => (
                  <tr key={a.id}>
                    {isFinance && <td style={{ paddingLeft: 20, fontWeight: 500 }}>{nameOf(a.user_id)}</td>}
                    <td style={!isFinance ? { paddingLeft: 20 } : undefined}>{formatDate(a.issued_on)}</td>
                    <td>{METHODS[a.method]}</td>
                    <td className="text-muted">{a.reference || '—'}</td>
                    <td className="tabular" style={{ textAlign: 'right', fontWeight: 500 }}>{formatBDT(a.amount)}</td>
                    <td><span className={`badge ${STATUS[a.status]}`} style={{ textTransform: 'capitalize' }}>{a.status}</span>{a.settled_at && <div className="text-muted" style={{ fontSize: 11 }}>{formatDate(a.settled_at)}</div>}</td>
                    <td style={{ paddingRight: 20, textAlign: 'right' }}>{isFinance && a.status === 'outstanding' && <button className="btn btn-ghost btn-sm" onClick={() => voidIt(a.id)}><Ban size={12} />{t('Void')}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div></div>
  )
}
