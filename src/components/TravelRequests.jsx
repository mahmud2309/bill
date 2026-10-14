import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { Plus, AlertCircle, Plane, X } from 'lucide-react'
import { formatBDT, formatDate } from '../utils/format'
import { TRIP_TYPES, CITY_TIERS } from '../utils/roles'
import { ChainDots } from './ApprovalChain'

const today = () => new Date().toISOString().slice(0, 10)
const EMPTY = { purpose: '', destination: '', trip_type: 'outstation', city_tier: '', start_date: today(), end_date: today(), estimated_cost: '', advance_requested: '', notes: '' }
const STATUS = { pending: 'badge-warning', approved: 'badge-success', rejected: 'badge-danger', cancelled: 'badge-default' }

// Pre-trip approval. Goes through the same manager → finance chain as claims.
export default function TravelRequests() {
  const { user } = useAuth()
  const [list, setList] = useState([])
  const [steps, setSteps] = useState({})
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    const { data, error: e } = await supabase.from('travel_requests').select('*').eq('user_id', user.id).order('created_at', { ascending: false })
    if (e) setError(e.message)
    setList(data || [])
    const ids = (data || []).map(r => r.id)
    if (ids.length) {
      const { data: a } = await supabase.from('claim_approvals').select('*').in('request_id', ids).order('step_no')
      const by = {}; (a || []).forEach(s => { (by[s.request_id] ||= []).push(s) }); setSteps(by)
    }
    setLoading(false)
  }
  useEffect(() => { if (user) load() }, [user?.id])

  const save = async (e) => {
    e.preventDefault(); setError(''); setSaving(true)
    const { error: err } = await supabase.from('travel_requests').insert({
      user_id: user.id, purpose: form.purpose, destination: form.destination,
      trip_type: form.trip_type || null, city_tier: form.city_tier ? Number(form.city_tier) : null,
      start_date: form.start_date, end_date: form.end_date,
      estimated_cost: Number(form.estimated_cost) || 0, advance_requested: Number(form.advance_requested) || 0,
      notes: form.notes || null,
    })
    setSaving(false)
    if (err) { setError(err.message); return }
    setForm(null); load()
  }
  const cancel = async (id) => {
    const { error: err } = await supabase.from('travel_requests').update({ status: 'cancelled' }).eq('id', id)
    if (err) setError(err.message); else load()
  }
  const f = (k) => ({ value: form[k], onChange: e => setForm({ ...form, [k]: e.target.value }) })

  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Travel requests')}</h1>
          <p className="page-sub">Get a trip approved before you travel. Approved trips (and any cash advance) can be linked to the claim afterwards.</p>
        </div>
        {!form && <button className="btn btn-primary" onClick={() => setForm({ ...EMPTY })}><Plus size={15} />{t('New request')}</button>}
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}

      {form && (
        <form className="card" style={{ padding: 20, marginBottom: 20 }} onSubmit={save}>
          <div className="grid-2" style={{ gap: 12 }}>
            <label className="form-label">{t('Purpose')}<input className="form-input" required {...f('purpose')} placeholder="Client audit" /></label>
            <label className="form-label">{t('Destination')}<input className="form-input" required {...f('destination')} placeholder="Chattogram" /></label>
            <label className="form-label">{t('Trip type')}<select className="form-select" {...f('trip_type')}>{Object.entries(TRIP_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="form-label">{t('City tier')}<select className="form-select" {...f('city_tier')}><option value="">—</option>{Object.entries(CITY_TIERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="form-label">{t('From')}<input className="form-input" type="date" required {...f('start_date')} /></label>
            <label className="form-label">{t('To')}<input className="form-input" type="date" required min={form.start_date} {...f('end_date')} /></label>
            <label className="form-label">Estimated cost (৳)<input className="form-input" type="number" min="0" {...f('estimated_cost')} /></label>
            <label className="form-label">Cash advance needed (৳)<input className="form-input" type="number" min="0" {...f('advance_requested')} /></label>
          </div>
          <label className="form-label" style={{ marginTop: 12, display: 'block' }}>{t('Notes')}<textarea className="form-textarea" style={{ minHeight: 60 }} {...f('notes')} /></label>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>{t('Cancel')}</button>
            <button className="btn btn-primary" disabled={saving}>{t('Submit for approval')}</button>
          </div>
        </form>
      )}

      <div className="card" style={{ overflow: 'hidden' }}>
        {loading ? <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : list.length === 0 ? (
          <div style={{ padding: 56, textAlign: 'center' }}>
            <div className="icon-tile tone-brand" style={{ margin: '0 auto' }}><Plane size={18} /></div>
            <p style={{ fontWeight: 600, marginTop: 12 }}>{t('No travel requests yet')}</p>
            <p className="text-muted">Create one before your next trip.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th style={{ paddingLeft: 20 }}>{t('Trip')}</th><th>{t('Dates')}</th><th>{t('Approval')}</th><th style={{ textAlign: 'right' }}>{t('Estimate')}</th><th style={{ textAlign: 'right' }}>{t('Advance')}</th><th>{t('Status')}</th><th style={{ paddingRight: 20 }} /></tr></thead>
              <tbody>
                {list.map(r => (
                  <tr key={r.id}>
                    <td style={{ paddingLeft: 20 }}><div style={{ fontWeight: 500 }}>{r.destination}</div><div className="text-muted" style={{ fontSize: 12 }}>{r.purpose}</div></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDate(r.start_date)} – {formatDate(r.end_date)}</td>
                    <td><ChainDots steps={steps[r.id] || []} /></td>
                    <td className="tabular" style={{ textAlign: 'right' }}>{formatBDT(r.estimated_cost)}</td>
                    <td className="tabular" style={{ textAlign: 'right' }}>{Number(r.advance_requested) ? formatBDT(r.advance_requested) : '—'}</td>
                    <td><span className={`badge ${STATUS[r.status]}`} style={{ textTransform: 'capitalize' }}>{r.status}</span></td>
                    <td style={{ paddingRight: 20, textAlign: 'right' }}>{['pending', 'approved'].includes(r.status) && <button className="btn btn-ghost btn-sm" onClick={() => cancel(r.id)} title="Cancel request"><X size={13} />{t('Cancel')}</button>}</td>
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
