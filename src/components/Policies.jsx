import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { Plus, Save, X, Trash2, ShieldCheck, AlertCircle } from 'lucide-react'
import { CITY_TIERS, TRIP_TYPES } from '../utils/roles'
import { formatBDT } from '../utils/format'

const EMPTY = { name: '', grade: '', city_tier: '', trip_type: '', breakfast_cap: '', lunch_cap: '', dinner_cap: '', per_diem_cap: '', hotel_cap: '', per_km_rate: '', max_claim_total: '', active: true }
const CAPS = [['breakfast_cap', 'Breakfast cap'], ['lunch_cap', 'Lunch cap'], ['dinner_cap', 'Dinner cap'], ['per_diem_cap', 'Per-diem (meals/day)'], ['hotel_cap', 'Hotel / night'], ['per_km_rate', 'Mileage ৳/km'], ['max_claim_total', 'Max claim total']]
const num = (v) => (v === '' || v == null ? null : Number(v))
const money = (v) => (v == null ? <span className="text-muted">—</span> : formatBDT(v, 0))

export default function Policies() {
  const { org, isFinance } = useAuth()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState(null)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    const { data, error: err } = await supabase.from('travel_policies').select('*').eq('org_id', org.id).order('created_at')
    if (err) setError(err.message)
    setRows(data || []); setLoading(false)
  }
  useEffect(() => { if (org) load() }, [org?.id])

  const save = async (e) => {
    e.preventDefault(); setSaving(true); setError('')
    const payload = {
      org_id: org.id, name: edit.name.trim(), grade: edit.grade.trim() || null,
      city_tier: num(edit.city_tier), trip_type: edit.trip_type || null, active: !!edit.active,
      updated_at: new Date().toISOString(),
      ...Object.fromEntries(CAPS.map(([k]) => [k, num(edit[k])])),
    }
    const q = edit.id ? supabase.from('travel_policies').update(payload).eq('id', edit.id) : supabase.from('travel_policies').insert(payload)
    const { error: err } = await q
    setSaving(false)
    if (err) setError(err.message); else { setEdit(null); load() }
  }

  const remove = async (p) => {
    if (!window.confirm(`Delete policy "${p.name}"?`)) return
    const { error: err } = await supabase.from('travel_policies').delete().eq('id', p.id)
    if (err) setError(err.message); else load()
  }

  const scope = (p) => [p.grade ? `Grade ${p.grade}` : 'All grades', p.city_tier ? `Tier ${p.city_tier}` : 'All tiers', p.trip_type ? TRIP_TYPES[p.trip_type] : 'Any trip'].join(' · ')

  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Travel policies')}</h1>
          <p className="page-sub">Caps by grade, city tier and trip type. The most specific active rule applies; claims over a cap are flagged for approvers.</p>
        </div>
        {isFinance && <button className="btn btn-primary" onClick={() => setEdit({ ...EMPTY })}><Plus size={15} />{t('New policy')}</button>}
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}

      {edit && (
        <form className="card" style={{ padding: 20, marginBottom: 20 }} onSubmit={save}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
            <div className="card-title">{edit.id ? 'Edit policy' : 'New policy'}</div>
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setEdit(null)}><X size={14} /></button>
          </div>
          <div className="grid-4">
            <div className="form-group"><label className="form-label">{t('Name')}</label><input className="form-input" required value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="Outstation · E-3" /></div>
            <div className="form-group"><label className="form-label">Grade (blank = any)</label><input className="form-input" value={edit.grade || ''} onChange={e => setEdit({ ...edit, grade: e.target.value })} placeholder="E-3" /></div>
            <div className="form-group"><label className="form-label">{t('City tier')}</label>
              <select className="form-select" value={edit.city_tier || ''} onChange={e => setEdit({ ...edit, city_tier: e.target.value })}><option value="">{t('Any')}</option>{Object.entries(CITY_TIERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div className="form-group"><label className="form-label">{t('Trip type')}</label>
              <select className="form-select" value={edit.trip_type || ''} onChange={e => setEdit({ ...edit, trip_type: e.target.value })}><option value="">{t('Any')}</option>{Object.entries(TRIP_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
          <div className="grid-4" style={{ marginTop: 14 }}>
            {CAPS.map(([k, l]) => (
              <div className="form-group" key={k}><label className="form-label">{l} (৳)</label>
                <input className="form-input" type="number" min="0" step="0.01" value={edit[k] ?? ''} onChange={e => setEdit({ ...edit, [k]: e.target.value })} placeholder="No cap" /></div>
            ))}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'end', paddingBottom: 10 }}>
              <input type="checkbox" checked={!!edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} /> Active
            </label>
          </div>
          <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setEdit(null)}>{t('Cancel')}</button>
            <button className="btn btn-primary" disabled={saving}>{saving ? <div className="spinner" /> : <><Save size={14} />{t('Save policy')}</>}</button>
          </div>
        </form>
      )}

      <div className="card" style={{ overflow: 'hidden' }}>
        {loading ? <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : rows.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center' }}>
            <div className="icon-tile" style={{ margin: '0 auto' }}><ShieldCheck size={18} /></div>
            <p style={{ fontWeight: 600, marginTop: 12 }}>No policies yet</p>
            <p className="text-muted">Without a policy, claims are not checked against any caps.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th style={{ paddingLeft: 20 }}>{t('Policy')}</th><th>{t('Breakfast')}</th><th>{t('Lunch')}</th><th>{t('Dinner')}</th><th>{t('Per-diem')}</th><th>Hotel/night</th><th>Max claim</th><th>{t('Status')}</th>{isFinance && <th style={{ paddingRight: 20 }} />}</tr></thead>
              <tbody>
                {rows.map(p => (
                  <tr key={p.id}>
                    <td style={{ paddingLeft: 20 }}><div style={{ fontWeight: 500 }}>{p.name}</div><div className="text-muted" style={{ fontSize: 12 }}>{scope(p)}</div></td>
                    <td className="tabular">{money(p.breakfast_cap)}</td><td className="tabular">{money(p.lunch_cap)}</td><td className="tabular">{money(p.dinner_cap)}</td>
                    <td className="tabular">{money(p.per_diem_cap)}</td><td className="tabular">{money(p.hotel_cap)}</td><td className="tabular">{money(p.max_claim_total)}</td>
                    <td><span className={`badge ${p.active ? 'badge-success' : 'badge-default'}`}>{p.active ? 'Active' : 'Off'}</span></td>
                    {isFinance && <td style={{ paddingRight: 20, whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="btn btn-secondary btn-sm" onClick={() => setEdit({ ...EMPTY, ...p })}>{t('Edit')}</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => remove(p)} title="Delete"><Trash2 size={13} /></button>
                    </td>}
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
