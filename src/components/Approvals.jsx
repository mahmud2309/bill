import { useEffect, useMemo, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { Check, X, AlertCircle, Inbox, Clock, Flag, Banknote, UserCheck, Trash2 } from 'lucide-react'
import { formatBDT, formatDate } from '../utils/format'
import PolicyFlags from './PolicyFlags'
import ApprovalChain, { ChainDots } from './ApprovalChain'

const hoursSince = (d) => Math.max(0, (Date.now() - new Date(d).getTime()) / 36e5)
const ago = (d) => { const h = hoursSince(d); return h < 1 ? 'just now' : h < 24 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago` }

export default function Approvals() {
  const { user, org } = useAuth()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('all')
  const [selId, setSelId] = useState(null)
  const [comment, setComment] = useState('')
  const [acting, setActing] = useState('')
  const [members, setMembers] = useState([])
  const [delegations, setDelegations] = useState([])
  const [dl, setDl] = useState({ delegate: '', ends: '' })

  const load = async () => {
    setLoading(true); setError('')
    const [q, m, d] = await Promise.all([
      supabase.rpc('my_approval_queue'),
      supabase.from('profiles').select('id, employee_name, email, role, is_super_admin').eq('org_id', org.id).or('is_super_admin.is.null,is_super_admin.eq.false'),
      supabase.from('approval_delegations').select('*').order('created_at', { ascending: false }),
    ])
    if (q.error) setError(q.error.message)
    const norm = (q.data || []).map(i => i.kind === 'request' ? {
      ...i, key: 'r' + i.request_id,
      claim: { purpose: `Trip: ${i.request.destination} — ${i.request.purpose}`, claim_date: i.request.start_date, total_amount: i.request.estimated_cost,
               advance_bill: i.request.advance_requested, created_at: i.request.created_at, itinerary: [], policy_flags: [], fraud_flags: [], dinner: 0, end_date: i.request.end_date },
    } : { ...i, key: 'c' + i.claim_id, kind: 'claim' })
    setItems(norm); setMembers((m.data || []).filter(x => !x.is_super_admin)); setDelegations(d.data || [])
    setLoading(false)
  }
  useEffect(() => { if (org) load() }, [org?.id])

  const flagsOf = (c) => [...(c?.fraud_flags || []), ...(c?.policy_flags || [])]
  const flagged = items.filter(i => flagsOf(i.claim).length)
  const visible = tab === 'flagged' ? flagged : tab === 'manager' ? items.filter(i => i.role === 'manager') : tab === 'finance' ? items.filter(i => i.role === 'finance') : tab === 'trips' ? items.filter(i => i.kind === 'request') : items
  const sel = useMemo(() => visible.find(i => i.key === selId) || visible[0], [visible, selId])
  const total = items.reduce((s, i) => s + (parseFloat(i.claim?.total_amount) || 0), 0)
  const avgWait = items.length ? items.reduce((s, i) => s + hoursSince(i.created_at), 0) / items.length : 0
  const nameOf = (id) => { const p = members.find(x => x.id === id); return p ? (p.employee_name || p.email) : '—' }

  const act = async (item, action) => {
    setActing(item.key + action); setError('')
    const { error: err } = item.kind === 'request'
      ? await supabase.rpc('act_on_request', { p_req: item.request_id, p_action: action, p_comment: comment || null })
      : await supabase.rpc('act_on_claim', { p_claim: item.claim_id, p_action: action, p_comment: comment || null })
    setActing('')
    if (err) { setError(err.message); return }
    setComment(''); setSelId(null); load()
  }

  const addDelegation = async (e) => {
    e.preventDefault(); setError('')
    const { error: err } = await supabase.from('approval_delegations').insert({ org_id: org.id, delegator_id: user.id, delegate_id: dl.delegate, ends_on: dl.ends })
    if (err) setError(err.message); else { setDl({ delegate: '', ends: '' }); load() }
  }
  const removeDelegation = async (id) => {
    const { error: err } = await supabase.from('approval_delegations').delete().eq('id', id)
    if (err) setError(err.message); else load()
  }

  const stats = [
    { label: 'Waiting on you', value: `${items.length} item${items.length === 1 ? '' : 's'}`, icon: Inbox, tone: 'brand' },
    { label: 'Total value', value: formatBDT(total, 0), icon: Banknote, tone: 'slate' },
    { label: 'Flagged', value: `${flagged.length} claim${flagged.length === 1 ? '' : 's'}`, icon: Flag, tone: 'rose' },
    { label: 'Avg. time in queue', value: avgWait < 1 ? '< 1h' : avgWait < 48 ? `${Math.round(avgWait)}h` : `${Math.round(avgWait / 24)}d`, icon: Clock, tone: 'emerald' },
  ]

  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Approval queue')}</h1>
          <p className="page-sub">Claims waiting for your decision · manager → finance</p>
        </div>
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}

      <div className="rg-4" style={{ marginBottom: 20 }}>
        {stats.map(s => (
          <div key={s.label} className="card" style={{ padding: 16, display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className={`icon-tile tone-${s.tone}`}><s.icon size={17} /></div>
            <div><div className="text-muted" style={{ fontSize: 12 }}>{t(s.label)}</div><div style={{ fontSize: 19, fontWeight: 600, letterSpacing: '-0.01em' }} className="tabular">{loading ? '—' : s.value}</div></div>
          </div>
        ))}
      </div>

      <div className="rg-split" style={{ alignItems: 'start' }}>
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-head">
            <div className="seg">
              {[['all', `All ${items.length}`], ['flagged', `Flagged ${flagged.length}`], ['trips', 'Trips'], ['manager', 'Manager step'], ['finance', 'Finance step']].map(([k, l]) => (
                <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
              ))}
            </div>
            <span className="text-muted" style={{ fontSize: 12 }}>{t('Oldest first')}</span>
          </div>
          {loading ? <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : visible.length === 0 ? (
            <div style={{ padding: 56, textAlign: 'center', borderTop: '1px solid var(--border)' }}>
              <div className="icon-tile tone-emerald" style={{ margin: '0 auto' }}><Check size={18} /></div>
              <p style={{ fontWeight: 600, marginTop: 12 }}>{t('All caught up')}</p>
              <p className="text-muted">{t('Nothing is waiting for your approval.')}</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="queue-table">
                <thead><tr><th style={{ paddingLeft: 20 }}>{t('Employee')}</th><th>{t('Trip')}</th><th>{t('Stage')}</th><th>{t('Flags')}</th><th style={{ textAlign: 'right' }}>{t('Amount')}</th><th style={{ paddingRight: 20 }} /></tr></thead>
                <tbody>
                  {visible.map(i => {
                    const c = i.claim || {}; const on = sel?.key === i.key; const fl = flagsOf(c)
                    return (
                      <tr key={i.id} onClick={() => setSelId(i.key)} style={{ cursor: 'pointer', background: on ? 'var(--primary-50)' : undefined }}>
                        <td style={{ paddingLeft: 20, whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 500 }}>{i.employee?.employee_name || c.employee_name}</div>
                          <div className="text-muted" style={{ fontSize: 12 }}>{i.employee?.department || c.department || '—'}{i.employee?.grade ? ` · ${i.employee.grade}` : ''}</div>
                        </td>
                        <td style={{ maxWidth: 180 }}>
                          <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.kind === 'request' && <span className="badge badge-info" style={{ marginRight: 6, fontSize: 10 }}>{t('Pre-trip')}</span>}{c.purpose}</div>
                          <div className="text-muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{formatDate(c.claim_date)} · {ago(i.created_at)}</div>
                        </td>
                        <td><ChainDots steps={i.chain || []} /></td>
                        <td style={{ maxWidth: 150 }}><PolicyFlags flags={fl.slice(0, 1)} compact emptyText="Clean" />{fl.length > 1 && <span className="text-muted" style={{ fontSize: 11 }}> +{fl.length - 1}</span>}</td>
                        <td className="tabular" style={{ textAlign: 'right', fontWeight: 500, whiteSpace: 'nowrap' }}>{formatBDT(c.total_amount)}</td>
                        <td style={{ paddingRight: 20, whiteSpace: 'nowrap', textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                          <button className="btn btn-sm btn-success" title="Approve" disabled={!!acting} onClick={() => act(i, 'approve')}>{acting === i.key + 'approve' ? <div className="spinner" style={{ width: 12, height: 12 }} /> : <Check size={13} />}</button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {sel && (
            <div className="card" style={{ padding: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="badge badge-default">{sel.kind === 'request' ? 'Pre-trip · ' : ''}{sel.role === 'manager' ? 'Manager review' : 'Finance review'}</span>
                <span className="text-muted" style={{ fontSize: 12 }}>{formatDate(sel.claim?.claim_date)}</span>
              </div>
              <div style={{ fontWeight: 600, fontSize: 15, marginTop: 8 }}>{sel.claim?.purpose}</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>{sel.employee?.employee_name || sel.claim?.employee_name} · {sel.employee?.department || '—'}{sel.employee?.grade ? ` · Grade ${sel.employee.grade}` : ''}</div>
              {flagsOf(sel.claim).length > 0 && <div style={{ marginTop: 14 }}><PolicyFlags flags={flagsOf(sel.claim)} /></div>}
              {(sel.receipts || []).length > 0 && <div style={{ marginTop: 12, fontSize: 12.5 }}><span className="text-muted">Receipts: </span>{sel.receipts.map(r => <button key={r.id} type="button" className="btn btn-ghost btn-sm" onClick={async () => { const { data } = await supabase.storage.from('receipts').createSignedUrl(r.storage_path, 300); if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener') }}>{r.file_name || 'receipt'}</button>)}</div>}
              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(sel.kind === 'request' ? [['Dates', `${formatDate(sel.claim?.claim_date)} – ${formatDate(sel.claim?.end_date)}`], ['Advance requested', formatBDT(sel.claim?.advance_bill)]] : [['Trip legs', `${(sel.claim?.itinerary || []).length}`], ['Meals', formatBDT(sel.claim?.dinner)], ...(Number(sel.claim?.mileage_amount) ? [['Mileage', `${sel.claim.total_km} km · ${formatBDT(sel.claim.mileage_amount)}`]] : []), ['Advance', formatBDT(sel.claim?.advance_bill)]]).map(([a, b]) => (
                  <div key={a} style={{ display: 'flex', justifyContent: 'space-between' }}><span className="text-muted">{a}</span><span className="tabular">{b}</span></div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 8, fontWeight: 600 }}><span>{sel.kind === 'request' ? 'Estimate' : 'Total'}</span><span className="tabular">{formatBDT(sel.claim?.total_amount)}</span></div>
              </div>
              <div className="form-label" style={{ marginTop: 16, textTransform: 'uppercase', fontSize: 11, color: 'var(--text-muted)', letterSpacing: '.06em' }}>{t('Approval chain')}</div>
              <div style={{ marginTop: 8 }}><ApprovalChain steps={sel.chain || []} submittedAt={sel.claim?.created_at} compact /></div>
              <textarea className="form-textarea" style={{ marginTop: 14, minHeight: 64 }} placeholder="Comment (required to reject)" value={comment} onChange={e => setComment(e.target.value)} />
              <div className="grid-2" style={{ marginTop: 10, gap: 8 }}>
                <button className="btn btn-danger" style={{ justifyContent: 'center' }} disabled={!!acting} onClick={() => act(sel, 'reject')}><X size={14} />{t('Reject')}</button>
                <button className="btn btn-primary" style={{ justifyContent: 'center' }} disabled={!!acting} onClick={() => act(sel, 'approve')}><Check size={14} />{t('Approve')}</button>
              </div>
            </div>
          )}

          <form className="card" style={{ padding: 20 }} onSubmit={addDelegation}>
            <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><UserCheck size={16} color="var(--primary)" />{t('Delegate while away')}</div>
            <p className="text-muted" style={{ fontSize: 12.5, marginTop: 4 }}>Someone else can approve on your behalf until the end date.</p>
            <div className="grid-2" style={{ gap: 8, marginTop: 12 }}>
              <select className="form-select" required value={dl.delegate} onChange={e => setDl({ ...dl, delegate: e.target.value })}>
                <option value="">Delegate to…</option>
                {members.filter(m => m.id !== user.id).map(m => <option key={m.id} value={m.id}>{m.employee_name || m.email}</option>)}
              </select>
              <input className="form-input" type="date" required min={new Date().toISOString().slice(0, 10)} value={dl.ends} onChange={e => setDl({ ...dl, ends: e.target.value })} />
            </div>
            <button className="btn btn-secondary w-full" style={{ marginTop: 10, justifyContent: 'center' }}>{t('Add delegation')}</button>
            {delegations.length > 0 && (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {delegations.map(d => (
                  <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <span style={{ flex: 1 }}>{nameOf(d.delegator_id)} → <strong>{nameOf(d.delegate_id)}</strong> until {formatDate(d.ends_on)}</span>
                    {d.delegator_id === user.id && <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeDelegation(d.id)}><Trash2 size={12} /></button>}
                  </div>
                ))}
              </div>
            )}
          </form>
        </div>
      </div>
    </div></div>
  )
}
