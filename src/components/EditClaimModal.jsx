import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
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
    } catch(e) {}
  }, [claim])

  const upd = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const updRow = (id, field, val) => setRows(rs => rs.map(r => r.id === id ? { ...r, [field]: val } : r))
  const newRow = () => ({ id: Date.now() + Math.random(), date: form.claimDate, from: '', timeFrom: '', to: '', timeTo: '', transport: '', amount: '0', remark: '' })

  const newExtraCost = () => ({ id: Date.now() + Math.random(), name: '', amount: '0', remarks: '' })
  const addExtraCost = () => setExtraCosts(prev => [...prev, newExtraCost()])
  const updExtraCost = (id, field, val) => setExtraCosts(prev => prev.map(c => c.id === id ? { ...c, [field]: val } : c))
  const removeExtraCost = (id) => setExtraCosts(prev => prev.filter(c => c.id !== id))

  const tripTotal = rows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0)
  const mealTotal = Object.values(form.meals).reduce((sum, m) => sum + (m.selected ? (parseFloat(m.amount) || 0) : 0), 0)
  const extraTotal = extraCosts.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0)
  const totalBill = tripTotal + mealTotal + extraTotal
  const advanceAmt = parseFloat(form.advanceBill) || 0
  const due = totalBill - advanceAmt

  const handleSubmit = async () => {
    setSubmitting(true)
    setError('')
    try {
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
      }).eq('id', claim.id)
      if (err1) throw err1

      // 2. Insert audit history
      const diffSummary = []
      if (parseFloat(claim.total_amount) !== totalBill) diffSummary.push(`Total changed from Tk ${claim.total_amount} to Tk ${totalBill}`)
      if (claim.purpose !== form.purpose) diffSummary.push('Purpose updated')
      if (parseFloat(claim.advance_bill) !== advanceAmt) diffSummary.push('Advance bill updated')
      if (JSON.stringify(claim.itinerary) !== JSON.stringify(rows)) diffSummary.push('Itinerary modified')
      if (JSON.stringify(claim.extra_costs || []) !== JSON.stringify(extraCosts)) diffSummary.push('Extra costs updated')
      
      const { error: err2 } = await supabase.from('claim_edits').insert([{
        claim_id: claim.id,
        edited_by: user.id,
        editor_email: user.email,
        previous_total: claim.total_amount,
        new_total: totalBill,
        changes_summary: diffSummary.join(', ') || 'Minor details updated',
        previous_data: claim
      }])
      if (err2) {
        console.error('Failed to log edit history:', err2)
        throw new Error('Edit succeeded, but History failed to save! Make sure you ran the SQL migration.')
      }

      onSuccess()
    } catch (e) {
      setError(e.message || 'Failed to update claim.')
      setSubmitting(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
        onClick={onClose}
      />
      <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="glass"
        style={{ position: 'relative', width: '100%', maxWidth: 900, maxHeight: '90vh', overflowY: 'auto', padding: 28, background: 'var(--surface)' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Edit Claim</h2>
            <p className="text-muted text-sm">Modifying claim for {claim.employee_name}</p>
          </div>
          <button className="btn btn-ghost" onClick={onClose} style={{ padding: 8 }}><X size={18} /></button>
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 16 }}>
            <AlertCircle size={15} /> {error}
          </div>
        )}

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
            <label className="form-label" style={{ marginBottom: 0 }}>Itinerary</label>
            <button className="btn btn-secondary btn-sm" onClick={() => setRows(rs => [...rs, newRow()])}>
              <Plus size={13} /> Add Row
            </button>
          </div>
          <div style={{ overflowX: 'auto', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)' }}>
            <table style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th>Date</th><th>From</th><th>Time</th><th>To</th><th>Time</th><th>Transport</th><th>Amount (Tk)</th><th>Remark</th><th></th>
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
          <div className="form-group" style={{ padding: '16px 20px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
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
          
          <div className="form-group" style={{ padding: '16px 20px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', display: 'flex', flexDirection: 'column' }}>
            <label className="form-label" style={{ marginBottom: 16 }}>Advance Bill</label>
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
        <div className="form-group" style={{ padding: '16px 20px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Receipt size={16} color="var(--primary)" />
              <label className="form-label" style={{ marginBottom: 0 }}>Extra Costs / Other Expenses</label>
              {extraCosts.length > 0 && (
                <span style={{ fontSize: '0.75rem', padding: '1px 8px', borderRadius: 10, background: 'rgba(99,102,241,0.15)', color: 'var(--primary)', fontWeight: 600 }}>
                  Tk {extraTotal.toFixed(2)}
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
            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--accent)' }}>Tk {totalBill.toFixed(2)}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
              Trip Tk {tripTotal} + Meals Tk {mealTotal}{extraTotal > 0 ? ` + Extra Tk ${extraTotal}` : ''}
            </div>
          </div>
          <div style={{ padding: '14px 18px', background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.2)', borderRadius: 10 }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 4 }}>Due Amount</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: due < 0 ? 'var(--danger)' : 'var(--primary)' }}>Tk {due.toFixed(2)}</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSubmit} disabled={submitting || !form.purpose.trim()}>
            {submitting ? <div className="spinner" /> : <Save size={15} />}
            {submitting ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </motion.div>
    </div>
  )
}
