import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { formatBDT } from '../utils/format'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { computeClaimTotals, toNum } from '../utils/claimTotals'
import ClaimExtras from './ClaimExtras'
import { X, Save, AlertCircle, Plus, Trash2, Receipt } from 'lucide-react'

export default function EditClaimModal({ claim, onClose, onSuccess }) {
  const { user } = useAuth()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const [form, setForm] = useState({
    purpose: claim.purpose || '',
    claimDate: claim.claim_date || new Date().toISOString().split('T')[0],
    advanceBill: String(claim.advance_bill || 0),
    meals: { Breakfast: { selected: false, amount: '0', remark: '' }, Lunch: { selected: false, amount: '0', remark: '' }, Dinner: { selected: false, amount: '0', remark: '' } }
  })
  
  const [rows, setRows] = useState(claim.itinerary || [])
  const [extraCosts, setExtraCosts] = useState(Array.isArray(claim.extra_costs) ? claim.extra_costs : [])
  const [extras, setExtras] = useState({ km: claim.total_km ? String(claim.total_km) : '', rate: claim.rate_per_km ? String(claim.rate_per_km) : '', requestId: claim.travel_request_id || '', advanceId: claim.advance_id || '' })
  const [receipts, setReceipts] = useState([])
  useEffect(() => {
    supabase.from('claim_receipts').select('*').eq('claim_id', claim.id).then(({ data }) => setReceipts((data || []).map(r => ({ ...r, ocr: 'done' }))))
  }, [claim.id])

  useEffect(() => {
    try {
      if (claim.extra_costs && Array.isArray(claim.extra_costs)) {
        setExtraCosts(claim.extra_costs)
      }
      if (claim.notes && claim.notes.startsWith('{')) {
        const parsed = JSON.parse(claim.notes)
        setForm(f => ({
          ...f,
          meals: {
            Breakfast: { selected: false, amount: '0', remark: '', ...(parsed.Breakfast || {}) },
            Lunch:     { selected: false, amount: '0', remark: '', ...(parsed.Lunch || {}) },
            Dinner:    { selected: false, amount: '0', remark: '', ...(parsed.Dinner || {}) },
          }
        }))
      } else if (parseFloat(claim.dinner) > 0) {
        setForm(f => ({ ...f, meals: { ...f.meals, Dinner: { selected: true, amount: String(claim.dinner), remark: '' } } }))
      }
    } catch (e) {
      console.warn('Could not parse saved meals for this claim:', e)
    }
  }, [claim])

  const upd = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const updRow = (id, field, val) => setRows(rs => rs.map(r => r.id === id ? { ...r, [field]: val } : r))
  const newRow = () => ({ id: Date.now() + Math.random(), date: form.claimDate, from: '', timeFrom: '', to: '', timeTo: '', transport: '', amount: '0', remark: '' })

  const newExtraCost = () => ({ id: Date.now() + Math.random(), name: '', amount: '0', remarks: '' })
  const addExtraCost = () => setExtraCosts(prev => [...prev, newExtraCost()])
  const updExtraCost = (id, field, val) => setExtraCosts(prev => prev.map(c => c.id === id ? { ...c, [field]: val } : c))
  const removeExtraCost = (id) => setExtraCosts(prev => prev.filter(c => c.id !== id))

  const { tripTotal, mealTotal, extraTotal, totalBill, advanceAmt, due } =
    computeClaimTotals({ rows, meals: form.meals, extraCosts, advanceBill: form.advanceBill, km: extras.km, rate: extras.rate })

  const handleSubmit = async () => {
    setSubmitting(true)
    setError('')
    try {
      if (receipts.some(r => r.uploading || r.ocr === 'running')) throw new Error('Wait for receipts to finish uploading')
      // 1. Update claim
      const { error: err1 } = await supabase.from('claims').update({
        purpose: form.purpose,
        claim_date: form.claimDate,
        itinerary: rows,
        dinner: mealTotal,
        advance_bill: advanceAmt,
        due_amount: due,
        total_amount: totalBill,
        extra_costs: extraCosts,
        notes: JSON.stringify(form.meals),
        total_km: toNum(extras.km),
        rate_per_km: toNum(extras.km) > 0 ? toNum(extras.rate) : 0,
        advance_id: extras.advanceId || null,
        travel_request_id: extras.requestId || null,
      }).eq('id', claim.id)
      if (err1) throw err1
      for (const r of receipts.filter(r => r.id && !r.claim_id)) {
        await supabase.from('claim_receipts').update({
          claim_id: claim.id, ocr_vendor: r.ocr_vendor || null, ocr_date: r.ocr_date || null,
          ocr_amount: r.ocr_amount === '' || r.ocr_amount == null ? null : toNum(r.ocr_amount), ocr_text: r.ocr_text || null,
        }).eq('id', r.id)
      }

      // Edit history is recorded by the database trigger log_claim_edit.
      onSuccess()
    } catch (e) {
      setError(e.message || 'Failed to update claim.')
      setSubmitting(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(4px)' }}
        onClick={onClose}
      />
      <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="glass"
        style={{ position: 'relative', width: '100%', maxWidth: 900, maxHeight: '90vh', overflowY: 'auto', padding: 28, background: 'var(--surface)' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>{t('Edit Claim')}</h2>
            <p className="text-muted text-sm">Modifying claim for {claim.employee_name}</p>
          </div>
          <button className="btn btn-ghost" onClick={onClose} style={{ padding: 8 }}><X size={18} /></button>
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 16 }}>
            <AlertCircle size={15} /> {error}
          </div>
        )}

        <div style={{ marginBottom: 18 }}>
          <ClaimExtras
            value={extras} onChange={(k, v) => setExtras(x => ({ ...x, [k]: v }))}
            receipts={receipts} setReceipts={setReceipts} policy={null}
            ownerId={claim.user_id} keepAdvanceId={claim.advance_id}
            onAddExtra={(name, amount) => setExtraCosts(prev => [...prev, { ...newExtraCost(), name, amount }])}
            onAdvance={(amt) => upd('advanceBill', String(amt || 0))}
          />
        </div>
        <div className="grid-2" style={{ marginBottom: 22 }}>
          <div className="form-group">
            <label className="form-label">Purpose of Visit *</label>
            <input className="form-input" value={form.purpose} onChange={e => upd('purpose', e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Claim Date *</label>
            <input type="date" className="form-input" value={form.claimDate} onChange={e => upd('claimDate', e.target.value)} />
          </div>
        </div>

        {/* Itinerary table */}
        <div style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <label className="form-label" style={{ marginBottom: 0 }}>{t('Itinerary')}</label>
            <button className="btn btn-secondary btn-sm" onClick={() => setRows(rs => [...rs, newRow()])}>
              <Plus size={13} /> Add Row
            </button>
          </div>
          <div style={{ overflowX: 'auto', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)' }}>
            <table style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th>{t('Date')}</th><th>{t('From')}</th><th>{t('Time')}</th><th>{t('To')}</th><th>{t('Time')}</th><th>{t('Transport')}</th><th>{t('Amount (Tk)')}</th><th>{t('Remark')}</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id}>
                    <td><input type="date" className="form-input" style={{ padding: '5px 8px', fontSize: '0.78rem', minWidth: 120 }} value={r.date} onChange={e => updRow(r.id, 'date', e.target.value)} /></td>
                    <td><input className="form-input" style={{ padding: '5px 8px', fontSize: '0.8rem', minWidth: 84 }} value={r.from} onChange={e => updRow(r.id, 'from', e.target.value)} /></td>
                    <td><input type="time" className="form-input" style={{ padding: '5px 8px', fontSize: '0.78rem', minWidth: 80 }} value={r.timeFrom} onChange={e => updRow(r.id, 'timeFrom', e.target.value)} /></td>
                    <td><input className="form-input" style={{ padding: '5px 8px', fontSize: '0.8rem', minWidth: 84 }} value={r.to} onChange={e => updRow(r.id, 'to', e.target.value)} /></td>
                    <td><input type="time" className="form-input" style={{ padding: '5px 8px', fontSize: '0.78rem', minWidth: 80 }} value={r.timeTo} onChange={e => updRow(r.id, 'timeTo', e.target.value)} /></td>
                    <td><input list="transport-opts" className="form-input" style={{ padding: '5px 8px', fontSize: '0.8rem', minWidth: 96 }} value={r.transport} onChange={e => updRow(r.id, 'transport', e.target.value)} /></td>
                    <td><input type="number" className="form-input" style={{ padding: '5px 8px', fontSize: '0.8rem', width: 78 }} min="0" step="1" value={r.amount} onChange={e => updRow(r.id, 'amount', e.target.value)} onBlur={() => { if (r.amount === '') updRow(r.id, 'amount', '0') }} onFocus={() => { if (r.amount === '0') updRow(r.id, 'amount', '') }} /></td>
                    <td><input className="form-input" style={{ padding: '5px 8px', fontSize: '0.8rem', minWidth: 80 }} value={r.remark} onChange={e => updRow(r.id, 'remark', e.target.value)} /></td>
                    <td>
                      <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)', padding: 4 }} onClick={() => setRows(rs => rs.filter(x => x.id !== r.id))} disabled={rows.length === 1}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Meals & Advance */}
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 20, marginBottom: 24 }}>
          <div className="form-group" style={{ padding: '16px 20px', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label className="form-label" style={{ marginBottom: 0 }}>Meals & Allowances</label>
              <div style={{ display: 'flex', gap: 12 }}>
                {['Breakfast', 'Lunch', 'Dinner'].map(m => (
                  <label key={m} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.8rem', color: form.meals[m]?.selected ? 'var(--text)' : 'var(--text-secondary)', cursor: 'pointer', fontWeight: form.meals[m]?.selected ? 600 : 400 }}>
                    <input type="checkbox" checked={form.meals[m]?.selected || false} onChange={(e) => upd('meals', { ...form.meals, [m]: { ...(form.meals[m] || {}), selected: e.target.checked } })} />
                    {m}
                  </label>
                ))}
              </div>
            </div>
            
            {Object.values(form.meals).some(m => m.selected) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16, paddingTop: 16, borderTop: '1px dashed var(--border)' }}>
                {['Breakfast', 'Lunch', 'Dinner'].map(m => form.meals[m]?.selected && (
                  <div key={m} style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 12, alignItems: 'center' }}>
                    <div>
                      <label className="form-label" style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginBottom: 4 }}>{m} Amount</label>
                      <div style={{ position: 'relative' }}>
                        <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontSize: '0.8rem' }}>Tk</span>
                        <input type="number" className="form-input" min="0" step="1" style={{ paddingLeft: 30, fontSize: '0.85rem' }}
                          value={form.meals[m].amount} 
                          onChange={e => upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: e.target.value } })}
                          onBlur={() => { if (form.meals[m].amount === '') upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: '0' } }) }}
                          onFocus={() => { if (form.meals[m].amount === '0') upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: '' } }) }} />
                      </div>
                    </div>
                    <div>
                      <label className="form-label" style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginBottom: 4 }}>{m} Remark</label>
                      <input type="text" className="form-input" placeholder={`Remark for ${m} (optional)`} style={{ fontSize: '0.85rem' }}
                        value={form.meals[m].remark || ''}
                        onChange={e => upd('meals', { ...form.meals, [m]: { ...form.meals[m], remark: e.target.value } })} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          
          <div className="form-group" style={{ padding: '16px 20px', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', display: 'flex', flexDirection: 'column' }}>
            <label className="form-label" style={{ marginBottom: 16 }}>{t('Advance Bill')}</label>
            <div style={{ position: 'relative', marginTop: 'auto' }}>
              <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontSize: '0.85rem' }}>Tk</span>
              <input type="number" className="form-input" min="0" step="1" style={{ paddingLeft: 34, height: 42, fontSize: '1.05rem', fontWeight: 600 }}
                value={form.advanceBill} 
                onChange={e => upd('advanceBill', e.target.value)}
                onBlur={() => { if (form.advanceBill === '') upd('advanceBill', '0') }}
                onFocus={() => { if (form.advanceBill === '0') upd('advanceBill', '') }} />
            </div>
          </div>
        </div>

        {/* Extra Costs */}
        <div className="form-group" style={{ padding: '16px 20px', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Receipt size={16} color="var(--primary)" />
              <label className="form-label" style={{ marginBottom: 0 }}>Extra Costs / Other Expenses</label>
              {extraCosts.length > 0 && (
                <span style={{ fontSize: '0.75rem', padding: '1px 8px', borderRadius: 10, background: 'rgba(99,102,241,0.15)', color: 'var(--primary)', fontWeight: 600 }}>
                  {formatBDT(extraTotal, 2)}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={addExtraCost}
              style={{ fontSize: '0.75rem', gap: 4, height: 28 }}
            >
              <Plus size={12} /> Add Extra Cost
            </button>
          </div>

          {extraCosts.length === 0 ? (
            <div style={{ padding: '10px 0 2px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              No extra costs added (Hotel, Courier, Tolls, etc.)
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
              {extraCosts.map((c) => (
                <div key={c.id} style={{ display: 'grid', gridTemplateColumns: '1.2fr 130px 1.5fr 36px', gap: 10, alignItems: 'center' }}>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Cost Name (e.g. Hotel)"
                    value={c.name}
                    onChange={e => updExtraCost(c.id, 'name', e.target.value)}
                  />
                  <div style={{ position: 'relative' }}>
                    <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontSize: '0.8rem' }}>Tk</span>
                    <input
                      type="number"
                      className="form-input"
                      min="0"
                      style={{ paddingLeft: 30, fontSize: '0.85rem' }}
                      value={c.amount}
                      onChange={e => updExtraCost(c.id, 'amount', e.target.value)}
                    />
                  </div>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Remarks / Note (optional)"
                    value={c.remarks || ''}
                    onChange={e => updExtraCost(c.id, 'remarks', e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => removeExtraCost(c.id)}
                    style={{ width: 34, height: 34, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)' }}
                    title="Remove cost"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 24 }}>
          <div style={{ padding: '14px 18px', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.2)', borderRadius: 10 }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 4 }}>New Total Bill</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 600, color: 'var(--text-primary)' }}>{formatBDT(totalBill, 2)}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
              Trip {formatBDT(tripTotal)} + Meals {formatBDT(mealTotal)}{extraTotal > 0 ? ` + Extra ${formatBDT(extraTotal)}` : ''}
            </div>
          </div>
          <div style={{ padding: '14px 18px', background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.2)', borderRadius: 10 }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 4 }}>Due Amount</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--primary)' }}>{formatBDT(due, 2)}</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
          <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button className="btn btn-primary" onClick={handleSubmit} disabled={submitting || !form.purpose.trim()}>
            {submitting ? <div className="spinner" /> : <Save size={15} />}
            {submitting ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </motion.div>
    </div>
  )
}
