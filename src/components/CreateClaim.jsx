import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { formatBDT } from '../utils/format'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { generateClaimPDF } from '../utils/pdfGenerator'
import { computeClaimTotals } from '../utils/claimTotals'
import TripPolicyBar from './TripPolicyBar'
import ClaimExtras from './ClaimExtras'
import { toNum } from '../utils/claimTotals'
import PDFPreviewModal from './PDFPreviewModal'
import {
  User, MapPin, ChevronRight, ChevronLeft,
  Check, Plus, Trash2, Sparkles, FileDown, AlertCircle,
  Calendar, Utensils, CreditCard, FileText, CheckCircle2,
  Coffee, Moon, X, Send, Receipt, ArrowRight, Clock, RotateCcw
} from 'lucide-react'
import { BD_TRANSPORTS } from '../utils/roles'

const newRow = () => ({
  id: Date.now() + Math.random(),
  date: new Date().toISOString().split('T')[0],
  from: '', timeFrom: '', to: '', timeTo: '',
  transport: '', amount: '0', remark: '',
})

const newExtraCost = () => ({
  id: Date.now() + Math.random(),
  name: '',
  amount: '',
  remarks: '',
})

const STEPS = [
  { n: 1, label: 'Trip & Expenses' },
  { n: 2, label: 'Review & Submit' },
]

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function toWords(n) {
  n = Math.round(Math.abs(n))
  if (!n) return 'Zero'
  let w = ''
  if (n >= 100000) { w += toWords(Math.floor(n / 100000)) + ' Lakh '; n %= 100000 }
  if (n >= 1000) { w += toWords(Math.floor(n / 1000)) + ' Thousand '; n %= 1000 }
  if (n >= 100) { w += ONES[Math.floor(n / 100)] + ' Hundred '; n %= 100 }
  if (n >= 20) { w += TENS[Math.floor(n / 10)] + ' '; n %= 10 }
  if (n > 0) { w += ONES[n] }
  return w.trim()
}

export default function CreateClaim() {
  const { user, profile, canCreateBill } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (canCreateBill === false) navigate('/dashboard')
  }, [canCreateBill, navigate])
  const [step, setStep] = useState(1)
  const [mobileTab, setMobileTab] = useState('trips') // 'trips' | 'meals' | 'settlement'
  const [showPdfModal, setShowPdfModal] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [showAiBox, setShowAiBox] = useState(false)
  const [error, setError] = useState('')
  const [aiInput, setAiInput] = useState('')
  const [profileMissing, setProfileMissing] = useState(false)

  const draftKey = user?.id ? `billflow_claim_draft_${user.id}` : null

  const [form, setForm] = useState(() => {
    try {
      const saved = sessionStorage.getItem('billflow_claim_draft_active')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed?.form) return parsed.form
      }
    } catch {}
    return {
      employeeName: '', employeeId: '', designation: '', department: '',
      purpose: '', claimDate: new Date().toISOString().split('T')[0],
      tripType: 'outstation', cityTier: '',
      advanceBill: '0', meals: {
        Breakfast: { selected: false, amount: '0', remark: '' },
        Lunch: { selected: false, amount: '0', remark: '' },
        Dinner: { selected: false, amount: '0', remark: '' }
      },
    }
  })

  const [rows, setRows] = useState(() => {
    try {
      const saved = sessionStorage.getItem('billflow_claim_draft_active')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed?.rows) && parsed.rows.length > 0) return parsed.rows
      }
    } catch {}
    return [newRow()]
  })
  const [extraCosts, setExtraCosts] = useState(() => {
    try {
      const saved = sessionStorage.getItem('billflow_claim_draft_active')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed?.extraCosts)) return parsed.extraCosts
      }
    } catch {}
    return []
  })
  const [extras, setExtras] = useState(() => {
    try {
      const saved = sessionStorage.getItem('billflow_claim_draft_active')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed?.extras) return parsed.extras
      }
    } catch {}
    return { km: '', rate: '', requestId: '', advanceId: '' }
  })
  const [receipts, setReceipts] = useState([])
  const [policy, setPolicy] = useState(null)

  // Save draft automatically so switching pages/tabs never loses form input
  useEffect(() => {
    try {
      sessionStorage.setItem('billflow_claim_draft_active', JSON.stringify({
        userId: user?.id || null,
        form,
        rows,
        extraCosts,
        extras
      }))
    } catch {}
  }, [user?.id, form, rows, extraCosts, extras])

  // Auto-load employee profile from profiles table (or metadata fallback)
  useEffect(() => {
    if (user) {
      const empName = profile?.employee_name || user.user_metadata?.employee_name
      if (!empName) {
        setProfileMissing(true)
      } else {
        setForm(f => ({
          ...f,
          employeeName: empName || '',
          employeeId:   profile?.employee_id   || user.user_metadata?.employee_id   || '',
          designation:  profile?.designation   || user.user_metadata?.designation  || '',
          department:   profile?.department    || user.user_metadata?.department   || '',
        }))
        setProfileMissing(false)
      }
    }
  }, [user, profile])

  const upd = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const updRow = (id, field, val) => setRows(rs => rs.map(r => r.id === id ? { ...r, [field]: val } : r))

  const addExtraCost = () => setExtraCosts(prev => [...prev, newExtraCost()])
  const updExtraCost = (id, field, val) => setExtraCosts(prev => prev.map(c => c.id === id ? { ...c, [field]: val } : c))
  const removeExtraCost = (id) => setExtraCosts(prev => prev.filter(c => c.id !== id))

  // Calculations
  const effRate = toNum(extras.rate) || toNum(policy?.per_km_rate)
  const { tripTotal, mealTotal, extraTotal, mileage, totalBill, advanceAmt, due } =
    computeClaimTotals({ rows, meals: form.meals, extraCosts, advanceBill: form.advanceBill, km: extras.km, rate: effRate })

  const extrasEl = (
    <ClaimExtras
      value={extras} onChange={(k, v) => setExtras(x => ({ ...x, [k]: v }))}
      receipts={receipts} setReceipts={setReceipts} policy={policy}
      onAddExtra={(name, amount) => setExtraCosts(prev => [...prev.filter(c => c.name || c.amount), { ...newExtraCost(), name, amount }])}
      onAdvance={(amt) => upd('advanceBill', String(amt || 0))}
      onClaimDate={(d) => upd('claimDate', d)}
    />
  )

  function parseTextToItinerary(text, defaultDate) {
    const result = {
      purpose: '',
      itinerary: []
    }

    const purposeMatch = text.match(/(?:purpose|reason|visit|subject)\s*:\s*([^.\n]+)/i)
    if (purposeMatch) {
      result.purpose = purposeMatch[1].trim()
      text = text.replace(purposeMatch[0], '')
    }

    const chunks = text
      .split(/(?:\r?\n|\.\s+|\s+then\s+|\s+and\s+then\s+|;\s*|\b\d+[\.\)]\s+)/i)
      .map(c => c.trim())
      .filter(c => c.length > 3)

    const transports = [
      { name: 'Rickshaw', regex: /\b(rickshaw|rikshaw|van)\b/i },
      { name: 'CNG', regex: /\b(cng|auto|autorickshaw|baby\s*taxi)\b/i },
      { name: 'Bus', regex: /\b(bus|local\s*bus)\b/i },
      { name: 'Bike / Pathao', regex: /\b(bike|pathao|motorcycle|ride)\b/i },
      { name: 'Uber / Car', regex: /\b(uber|car|cab|taxi|micro|microbus)\b/i },
      { name: 'Train', regex: /\b(train|metro|metro\s*rail)\b/i },
      { name: 'Flight', regex: /\b(flight|air|plane)\b/i },
    ]

    chunks.forEach((chunk, idx) => {
      let remark = ''
      const remarkMatch = chunk.match(/\(([^)]+)\)/)
      if (remarkMatch) {
        remark = remarkMatch[1].trim()
        chunk = chunk.replace(remarkMatch[0], '')
      }

      let transport = ''
      for (const t of transports) {
        if (t.regex.test(chunk)) {
          transport = t.name
          break
        }
      }

      let amount = '0'
      const amountMatch = chunk.match(/(?:tk|taka|bdt|\$)?\s*(\d+(?:\.\d+)?)\s*(?:tk|taka|bdt|\/-)?/i)
      if (amountMatch && parseFloat(amountMatch[1]) > 0) {
        amount = amountMatch[1]
      }

      let timeFrom = ''
      let timeTo = ''
      const timeMatches = chunk.match(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|AM|PM)?\b/g)
      if (timeMatches && timeMatches.length >= 2) {
        timeFrom = timeMatches[0]
        timeTo = timeMatches[1]
      }

      let from = ''
      let to = ''
      const routeMatch1 = chunk.match(/from\s+([a-zA-Z0-9\s-]+?)\s+(?:to|->)\s+([a-zA-Z0-9\s-]+?)(?:\s+(?:by|via|for|with|\d|tk|taka)|\s*$)/i)
      const routeMatch2 = chunk.match(/([a-zA-Z0-9\s-]+?)\s+(?:to|->)\s+([a-zA-Z0-9\s-]+?)(?:\s+(?:by|via|for|with|\d|tk|taka)|\s*$)/i)

      if (routeMatch1) {
        from = routeMatch1[1].trim()
        to = routeMatch1[2].trim()
      } else if (routeMatch2) {
        from = routeMatch2[1].trim()
        to = routeMatch2[2].trim()
      }

      const cleanPlace = (p) => p.replace(/\b(traveled|travelled|went|journey|trip|by|via|in|at)\b/gi, '').trim()
      if (from) from = cleanPlace(from)
      if (to) to = cleanPlace(to)

      if (from || to || amount !== '0' || transport) {
        result.itinerary.push({
          id: idx + 1,
          date: defaultDate || new Date().toISOString().split('T')[0],
          from: from || '',
          timeFrom: timeFrom || '',
          to: to || '',
          timeTo: timeTo || '',
          transport: transport || 'Rickshaw',
          amount: amount,
          remark: remark || ''
        })
      }
    })

    return result
  }

  const handleAIParse = async () => {
    if (!aiInput.trim()) return
    setAiLoading(true)
    setError('')
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 2000)
      
      const res = await fetch('http://127.0.0.1:5001/ai/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: aiInput }),
        signal: controller.signal
      }).catch(() => null)
      
      clearTimeout(timeoutId)

      if (res && res.ok) {
        const data = await res.json()
        if (data.purpose) upd('purpose', data.purpose)
        if (data.itinerary?.length) {
          setRows(data.itinerary.map((r, i) => ({
            id: i + 1,
            date: r.date || form.claimDate || '',
            from: r.from || '', timeFrom: r.timeFrom || '',
            to: r.to || '', timeTo: r.timeTo || '', transport: r.transport || '',
            amount: String(r.amount || '0'), remark: r.remark || '',
          })))
          setShowAiBox(false)
          return
        }
      }

      const parsed = parseTextToItinerary(aiInput, form.claimDate)
      if (parsed.purpose) upd('purpose', parsed.purpose)
      if (parsed.itinerary.length > 0) {
        setRows(parsed.itinerary)
        setShowAiBox(false)
      } else {
        setError('Could not extract routes. Example: "From Mohakhali to Banani by Rickshaw 60 Tk"')
      }
    } catch {
      const parsed = parseTextToItinerary(aiInput, form.claimDate)
      if (parsed.itinerary.length > 0) {
        setRows(parsed.itinerary)
        setShowAiBox(false)
      } else {
        setError('Could not extract routes. Example: "From Mohakhali to Banani by Rickshaw 60 Tk"')
      }
    } finally {
      setAiLoading(false)
    }
  }

  const handleSubmit = async () => {
    setSubmitting(true)
    setError('')
    try {
      if (receipts.some(r => r.uploading || r.ocr === 'running')) throw new Error('Wait for receipts to finish uploading')
      const { data: created, error: err } = await supabase.from('claims').insert([{
        user_id: user.id,
        employee_name: form.employeeName,
        employee_id: form.employeeId,
        designation: form.designation,
        department: form.department,
        claim_date: form.claimDate,
        purpose: form.purpose,
        itinerary: rows,
        total_km: toNum(extras.km),
        rate_per_km: toNum(extras.km) > 0 ? toNum(extras.rate) : 0,
        travel_request_id: extras.requestId || null,
        advance_id: extras.advanceId || null,
        dinner: mealTotal,
        advance_bill: advanceAmt,
        due_amount: due,
        total_amount: totalBill,
        extra_costs: extraCosts,
        status: 'pending',
        ai_input: aiInput || null,
        trip_type: form.tripType || null,
        city_tier: form.cityTier ? Number(form.cityTier) : null,
        notes: JSON.stringify(form.meals),
      }]).select('id').single()
      if (err) throw err
      for (const r of receipts.filter(r => r.id)) {
        await supabase.from('claim_receipts').update({
          claim_id: created.id, ocr_vendor: r.ocr_vendor || null, ocr_date: r.ocr_date || null,
          ocr_amount: r.ocr_amount === '' || r.ocr_amount == null ? null : toNum(r.ocr_amount), ocr_text: r.ocr_text || null,
        }).eq('id', r.id)
      }
      sessionStorage.removeItem('billflow_claim_draft_active')
      navigate('/history')
    } catch (e) {
      setError(e.message || 'Failed to submit claim.')
    } finally {
      setSubmitting(false)
    }
  }

  const handlePreviewPDF = () => {
    setShowPdfModal(true)
  }

  if (profileMissing) {
    return (
      <div className="page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="glass" style={{ padding: 36, textAlign: 'center', borderRadius: 'var(--radius-xl)', maxWidth: 480 }}>
          <User size={44} color="var(--primary)" style={{ margin: '0 auto 14px', display: 'block' }} />
          <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 8 }}>Profile Setup Required</h2>
          <p className="text-muted text-sm" style={{ marginBottom: 20 }}>
            Please complete your employee profile details before submitting reimbursement claims.
          </p>
          <button className="btn btn-primary" onClick={() => navigate('/profile')}>
            Go to Profile
          </button>
        </div>
      </div>
    )
  }

  const activeMealsCount = Object.values(form.meals).filter(m => m.selected).length
  const extrasCount = extraCosts.length

  return (
    <div className="no-scroll-view">
      
      {/* ── Top Header Bar (Single Compact Row on Desktop & Mobile) ── */}
      <div className="claim-header-bar">
        {/* Title & Employee Badge */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <div style={{
            width: 28,
            height: 28,
            borderRadius: 7,
            background: 'linear-gradient(135deg, var(--primary), var(--secondary))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#fff',
            fontWeight: 600,
            fontSize: '0.75rem',
            flexShrink: 0
          }}>
            TC
          </div>
          <div style={{ minWidth: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <h1 style={{ fontSize: '0.92rem', fontWeight: 600, letterSpacing: '-0.02em', margin: 0, whiteSpace: 'nowrap' }}>
                {step === 1 ? 'New Claim' : 'Review Claim'}
              </h1>
              <span className="badge badge-default hide-mobile" style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                {form.employeeName || 'Staff'} ({form.employeeId || 'ID'})
              </span>
            </div>
          </div>
        </div>

        {/* Stepper Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {STEPS.map((s, i) => (
            <div key={s.n} style={{ display: 'flex', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => (step > s.n || (s.n === 2 && form.purpose.trim())) && setStep(s.n)}
                disabled={s.n === 2 && !form.purpose.trim()}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '3px 8px',
                  borderRadius: 100,
                  border: `1px solid ${step === s.n ? 'var(--primary)' : 'var(--border)'}`,
                  background: step === s.n ? 'rgba(99, 102, 241, 0.15)' : 'transparent',
                  color: step === s.n ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontSize: '0.72rem',
                  fontWeight: step === s.n ? 700 : 500,
                  cursor: (step > s.n || (s.n === 2 && form.purpose.trim())) ? 'pointer' : 'default',
                  transition: 'var(--transition)'
                }}>
                <span style={{
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  background: step === s.n ? 'var(--primary)' : step > s.n ? 'var(--success)' : 'var(--border)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '0.62rem',
                  fontWeight: 700
                }}>
                  {step > s.n ? <Check size={10} /> : s.n}
                </span>
                <span className={s.n === 2 ? 'hide-mobile' : ''}>{s.label}</span>
              </button>
              {i < STEPS.length - 1 && <ChevronRight size={12} color="var(--text-muted)" style={{ margin: '0 1px' }} />}
            </div>
          ))}
        </div>

        {/* Live Net Due Quick Stat */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          padding: '3px 8px',
          borderRadius: 'var(--radius-sm)',
          background: 'rgba(99, 102, 241, 0.08)',
          border: '1px solid rgba(99, 102, 241, 0.2)',
          flexShrink: 0
        }}>
          <span style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
            Due:
          </span>
          <span style={{ fontSize: '0.85rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--accent)' }}>
            {formatBDT(due, 2)}
          </span>
        </div>
      </div>

      {/* Error notification */}
      {error && (
        <div className="alert alert-error" style={{ marginBottom: 6, padding: '5px 10px', fontSize: '0.78rem', flexShrink: 0 }}>
          <AlertCircle size={13} /> {error}
          <button onClick={() => setError('')} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* ── Main Workspace ── */}
      <AnimatePresence mode="wait">
        
        {/* ════════════ STEP 1: WORKSPACE ════════════ */}
        {step === 1 && (
          <motion.div
            key="step1"
            initial={{ opacity: 0, scale: 0.998 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.998 }}
            transition={{ duration: 0.12 }}
            style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
          >
            {/* ─────── DESKTOP VIEW (2 Columns) ─────── */}
            <div className="claim-workspace-grid claim-desktop-only">
              {/* LEFT PANEL: Purpose, Date, AI Bar & Table */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, overflow: 'hidden' }}>
                
                {/* Top Controls */}
                <div className="glass claim-top-controls" style={{ padding: '8px 12px' }}>
                  <div style={{ flex: 1, width: '100%', position: 'relative' }}>
                    <label style={{ fontSize: '0.65rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 2 }}>
                      <MapPin size={11} color="var(--primary)" /> {t('Purpose of Visit')} <span style={{ color: 'var(--danger)' }}>*</span>
                    </label>
                    <input
                      className="form-input-compact"
                      style={{ height: 30, fontSize: '0.8rem' }}
                      placeholder="e.g. Client visit & system integration at Steadfast Courier"
                      value={form.purpose}
                      onChange={e => upd('purpose', e.target.value)}
                    />
                  </div>

                  <div style={{ width: 140 }}>
                    <label style={{ fontSize: '0.65rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 2 }}>
                      <Calendar size={11} color="var(--primary)" /> {t('Claim Date')}
                    </label>
                    <input
                      type="date"
                      className="form-input-compact"
                      style={{ height: 30, fontSize: '0.8rem' }}
                      value={form.claimDate}
                      onChange={e => upd('claimDate', e.target.value)}
                    />
                  </div>

                  <div style={{ alignSelf: 'flex-end' }}>
                    <button
                      type="button"
                      onClick={() => setShowAiBox(!showAiBox)}
                      className="btn btn-secondary btn-sm"
                      style={{
                        height: 30,
                        gap: 5,
                        padding: '0 10px',
                        background: showAiBox ? 'var(--primary-50)' : 'var(--bg-subtle)',
                        borderColor: showAiBox ? 'var(--primary)' : 'var(--border)',
                        color: showAiBox ? 'var(--primary)' : 'var(--text-secondary)',
                      }}
                      title="Toggle AI prompt box"
                    >
                      <Sparkles size={12} color="var(--accent)" />
                      <span style={{ fontSize: '0.74rem' }}>{t('AI Autofill')}</span>
                    </button>
                  </div>
                </div>

                <TripPolicyBar
                  tripType={form.tripType} cityTier={form.cityTier}
                  onChange={(k, v) => upd(k, v)}
                  rows={rows} meals={form.meals} extraCosts={extraCosts} totalBill={totalBill}
                  km={extras.km} rate={extras.rate} onPolicy={setPolicy}
                />
                {extrasEl}

                {/* Collapsible AI Drawer */}
                {showAiBox && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    style={{
                      padding: 8,
                      background: 'linear-gradient(135deg, rgba(99,102,241,0.09) 0%, rgba(6,182,212,0.06) 100%)',
                      border: '1px solid rgba(99,102,241,0.3)',
                      borderRadius: 'var(--radius)',
                      flexShrink: 0
                    }}
                  >
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        className="form-input-compact"
                        style={{ flex: 1, height: 30, fontSize: '0.78rem', background: 'var(--bg-subtle)' }}
                        placeholder="e.g. From Mohakhali to Gulshan by Rickshaw 60 Tk, then to Banani by CNG 150 Tk..."
                        value={aiInput}
                        onChange={e => setAiInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleAIParse()}
                      />
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={handleAIParse}
                        disabled={aiLoading || !aiInput.trim()}
                        style={{ height: 30, gap: 4, fontSize: '0.74rem' }}
                      >
                        {aiLoading ? <div className="spinner" style={{ width: 11, height: 11 }} /> : <Send size={11} />}
                        {aiLoading ? 'Parsing...' : 'Parse'}
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => setShowAiBox(false)}
                        style={{ height: 30, padding: '0 6px' }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </motion.div>
                )}

                {/* Itinerary Table Container */}
                <div className="glass" style={{
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  borderRadius: 'var(--radius-lg)',
                  padding: '8px 10px',
                  overflow: 'hidden'
                }}>
                  {/* Table Action Bar */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, flexShrink: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <MapPin size={13} color="var(--accent)" />
                      <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>{t('Trip Itinerary')}</span>
                      <span className="badge badge-default" style={{ fontSize: '0.65rem', padding: '1px 6px' }}>
                        {rows.length} {rows.length === 1 ? 'leg' : 'legs'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Subtotal: <strong style={{ color: 'var(--text-primary)' }}>{formatBDT(tripTotal, 2)}</strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setRows(rs => [...rs, newRow()])}
                        style={{ height: 26, padding: '0 8px', fontSize: '0.72rem', gap: 3 }}
                      >
                        <Plus size={12} /> Add Row
                      </button>
                    </div>
                  </div>

                  {/* 1-Tap Bangladesh Transport Chips */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6, padding: '4px 8px', background: 'var(--surface-sunken)', borderRadius: 6 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>1-Tap Transport:</span>
                    {BD_TRANSPORTS.map(tr => (
                      <button
                        key={tr}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 7px', height: 21, fontSize: 11, background: '#ffffff', border: '1px solid var(--border)' }}
                        onClick={() => {
                          if (rows.length > 0) {
                            const lastId = rows[rows.length - 1].id
                            updRow(lastId, 'transport', tr)
                          }
                        }}
                      >
                        + {tr}
                      </button>
                    ))}
                  </div>

                  {/* Table Viewport */}
                  <div className="table-compact-scroll" style={{ border: '1px solid var(--border)', background: 'var(--bg-subtle)' }}>
                    <table>
                      <thead>
                        <tr>
                          <th style={{ width: 110 }}>{t('Date')}</th>
                          <th style={{ minWidth: 110 }}>From Location</th>
                          <th style={{ width: 80 }}>{t('Time From')}</th>
                          <th style={{ minWidth: 110 }}>{t('To Location')}</th>
                          <th style={{ width: 80 }}>{t('Time To')}</th>
                          <th style={{ width: 110 }}>{t('Transport')}</th>
                          <th style={{ width: 90 }}>{t('Amount (Tk)')}</th>
                          <th style={{ minWidth: 110 }}>{t('Remark')}</th>
                          <th style={{ width: 54, textAlign: 'center' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <input
                                type="date"
                                className="form-input-compact"
                                value={r.date}
                                onChange={e => updRow(r.id, 'date', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                className="form-input-compact"
                                placeholder="e.g. Mohakhali"
                                value={r.from}
                                onChange={e => updRow(r.id, 'from', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="time"
                                className="form-input-compact"
                                value={r.timeFrom}
                                onChange={e => updRow(r.id, 'timeFrom', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                className="form-input-compact"
                                placeholder="e.g. Gulshan-1"
                                value={r.to}
                                onChange={e => updRow(r.id, 'to', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="time"
                                className="form-input-compact"
                                value={r.timeTo}
                                onChange={e => updRow(r.id, 'timeTo', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                list="transport-opts"
                                className="form-input-compact"
                                placeholder="Rickshaw / CNG"
                                value={r.transport}
                                onChange={e => updRow(r.id, 'transport', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="form-input-compact"
                                style={{ fontWeight: 700, color: 'var(--text-primary)' }}
                                min="0"
                                step="1"
                                value={r.amount}
                                onChange={e => updRow(r.id, 'amount', e.target.value)}
                                onBlur={() => { if (r.amount === '') updRow(r.id, 'amount', '0') }}
                                onFocus={() => { if (r.amount === '0') updRow(r.id, 'amount', '') }}
                              />
                            </td>
                            <td>
                              <input
                                className="form-input-compact"
                                placeholder="Remark (optional)"
                                value={r.remark}
                                onChange={e => updRow(r.id, 'remark', e.target.value)}
                              />
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ padding: 0, height: 22, width: 22, marginRight: 2 }}
                                title="Add Return Leg (swaps From and To)"
                                onClick={() => {
                                  setRows(rs => [...rs, {
                                    id: Date.now() + Math.random(),
                                    date: r.date,
                                    from: r.to,
                                    timeFrom: '',
                                    to: r.from,
                                    timeTo: '',
                                    transport: r.transport,
                                    amount: r.amount,
                                    remark: 'Return leg'
                                  }])
                                }}
                              >
                                <RotateCcw size={11} color="var(--primary)" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ color: 'var(--danger)', padding: 0, height: 22, width: 22, opacity: rows.length === 1 ? 0.3 : 1 }}
                                onClick={() => rows.length > 1 && setRows(rs => rs.filter(x => x.id !== r.id))}
                                disabled={rows.length === 1}
                                title="Delete row"
                              >
                                <Trash2 size={11} />
                              </button>
                            </td>
                          </tr>
                        ))}

                        {/* Inline Add Trip Leg row right below the last row */}
                        <tr>
                          <td colSpan={9} style={{ padding: '6px 8px', textAlign: 'center', background: 'var(--bg-subtle)' }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setRows(rs => [...rs, newRow()])}
                              style={{
                                width: '100%',
                                height: 28,
                                border: '1px dashed var(--border)',
                                borderRadius: 'var(--radius-sm)',
                                color: 'var(--primary)',
                                fontSize: '0.74rem',
                                gap: 4,
                                justifyContent: 'center'
                              }}
                            >
                              <Plus size={12} /> Add Another Trip Leg
                            </button>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 6px', borderTop: '1px solid var(--border)', flexShrink: 0, marginTop: 4 }}>
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      Total {rows.length} {rows.length === 1 ? 'trip leg' : 'trip legs'} recorded
                    </span>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                      Trip Subtotal: <strong style={{ color: 'var(--text-primary)' }}>{formatBDT(tripTotal, 2)}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* RIGHT PANEL: Meals, Extras & Settlement */}
              <div className="glass" style={{
                display: 'flex',
                flexDirection: 'column',
                borderRadius: 'var(--radius-lg)',
                padding: '10px 12px',
                minHeight: 0,
                overflowY: 'auto'
              }}>
                {/* Compact Employee Header */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '5px 8px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  marginBottom: 8,
                  flexShrink: 0
                }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {form.employeeName || 'Staff'}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                    {form.employeeId || 'ID'} • {form.department || 'Dept'}
                  </div>
                </div>

                {/* Meals Allowance */}
                <div style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'rgba(245,158,11,0.03)',
                  border: '1px solid rgba(245,158,11,0.18)',
                  marginBottom: 8,
                  flexShrink: 0
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <Utensils size={12} color="var(--warning)" />
                      <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>{t('Daily Meals')}</span>
                    </div>
                    <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--warning)' }}>
                      {formatBDT(mealTotal, 2)}
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5, marginBottom: activeMealsCount ? 6 : 0 }}>
                    {[
                      { id: 'Breakfast', label: 'Bfast', icon: Coffee },
                      { id: 'Lunch', label: 'Lunch', icon: Utensils },
                      { id: 'Dinner', label: 'Dinner', icon: Moon },
                    ].map(m => {
                      const isSel = form.meals[m.id]?.selected
                      return (
                        <button
                          type="button"
                          key={m.id}
                          onClick={() => upd('meals', { ...form.meals, [m.id]: { ...form.meals[m.id], selected: !isSel } })}
                          style={{
                            padding: '4px 2px',
                            borderRadius: 'var(--radius-sm)',
                            border: `1px solid ${isSel ? 'var(--warning)' : 'var(--border)'}`,
                            background: isSel ? 'rgba(245,158,11,0.15)' : 'var(--bg-subtle)',
                            color: isSel ? '#b45309' : 'var(--text-secondary)',
                            fontSize: '0.7rem',
                            fontWeight: isSel ? 700 : 500,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 3,
                          }}
                        >
                          <m.icon size={10} color={isSel ? 'var(--warning)' : 'currentColor'} />
                          {m.label}
                        </button>
                      )
                    })}
                  </div>

                  {activeMealsCount > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 4, borderTop: '1px dashed rgba(245,158,11,0.2)' }}>
                      {['Breakfast', 'Lunch', 'Dinner'].map(m => form.meals[m]?.selected && (
                        <div key={m} style={{ display: 'grid', gridTemplateColumns: '70px 1fr', gap: 4, alignItems: 'center' }}>
                          <div style={{ position: 'relative' }}>
                            <span style={{ position: 'absolute', left: 4, top: '50%', transform: 'translateY(-50%)', fontSize: '0.65rem', color: 'var(--text-muted)' }}>Tk</span>
                            <input
                              type="number"
                              className="form-input-compact"
                              style={{ height: 26, paddingLeft: 18, fontSize: '0.72rem', fontWeight: 600 }}
                              value={form.meals[m].amount}
                              onChange={e => upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: e.target.value } })}
                              onBlur={() => { if (form.meals[m].amount === '') upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: '0' } }) }}
                              onFocus={() => { if (form.meals[m].amount === '0') upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: '' } }) }}
                            />
                          </div>
                          <input
                            type="text"
                            className="form-input-compact"
                            placeholder={`${m} note`}
                            style={{ height: 26, fontSize: '0.72rem' }}
                            value={form.meals[m].remark || ''}
                            onChange={e => upd('meals', { ...form.meals, [m]: { ...form.meals[m], remark: e.target.value } })}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Extra Costs (with Remarks Field Restored) */}
                <div style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'rgba(59,130,246,0.03)',
                  border: '1px solid rgba(59,130,246,0.2)',
                  marginBottom: 8,
                  flexShrink: 0
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <Receipt size={12} color="var(--primary)" />
                      <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>{t('Extra Costs')}</span>
                      {extrasCount > 0 && (
                        <span style={{ fontSize: '0.65rem', padding: '0 5px', borderRadius: 8, background: 'rgba(99,102,241,0.15)', color: 'var(--primary)', fontWeight: 600 }}>
                          {extrasCount}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--primary)' }}>
                        {formatBDT(extraTotal, 2)}
                      </span>
                      <button
                        type="button"
                        onClick={addExtraCost}
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '1px 5px', height: 20, fontSize: '0.68rem', gap: 2, color: 'var(--primary)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 3 }}
                      >
                        <Plus size={10} /> Add
                      </button>
                    </div>
                  </div>

                  {extraCosts.length === 0 ? (
                    <div style={{ padding: '4px 0', textAlign: 'center', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      No extra costs (Hotel, Courier, etc.)
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 140, overflowY: 'auto' }}>
                      {extraCosts.map((c) => (
                        <div key={c.id} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: 5, borderRadius: 'var(--radius-sm)', background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px 20px', gap: 4, alignItems: 'center' }}>
                            <input
                              type="text"
                              className="form-input-compact"
                              placeholder="Cost Name (e.g. Hotel)"
                              style={{ height: 24, fontSize: '0.72rem' }}
                              value={c.name}
                              onChange={e => updExtraCost(c.id, 'name', e.target.value)}
                            />
                            <div style={{ position: 'relative' }}>
                              <span style={{ position: 'absolute', left: 4, top: '50%', transform: 'translateY(-50%)', fontSize: '0.65rem', color: 'var(--text-muted)' }}>Tk</span>
                              <input
                                type="number"
                                className="form-input-compact"
                                placeholder="0"
                                style={{ height: 24, paddingLeft: 18, fontSize: '0.72rem', fontWeight: 600 }}
                                value={c.amount}
                                onChange={e => updExtraCost(c.id, 'amount', e.target.value)}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => removeExtraCost(c.id)}
                              className="btn btn-ghost"
                              style={{ padding: 0, width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)' }}
                              title="Remove cost"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                          <input
                            type="text"
                            className="form-input-compact"
                            placeholder="Remarks / Note (e.g. Invoice #104, receipt attached)"
                            style={{ height: 22, fontSize: '0.7rem', color: 'var(--text-secondary)' }}
                            value={c.remarks}
                            onChange={e => updExtraCost(c.id, 'remarks', e.target.value)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Settlement */}
                <div style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  marginBottom: 10,
                  flexShrink: 0
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6 }}>
                    <CreditCard size={12} color="var(--success)" />
                    <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>{t('Settlement')}</span>
                  </div>

                  <div style={{ marginBottom: 6 }}>
                    <label style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', marginBottom: 2, display: 'block' }}>
                      Advance Received (Tk)
                    </label>
                    <div style={{ position: 'relative' }}>
                      <span style={{ position: 'absolute', left: 7, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontSize: '0.72rem' }}>Tk</span>
                      <input
                        type="number"
                        className="form-input-compact"
                        style={{ height: 28, paddingLeft: 24, fontSize: '0.8rem', fontWeight: 700 }}
                        min="0"
                        step="1"
                        value={form.advanceBill}
                        onChange={e => upd('advanceBill', e.target.value)}
                        onBlur={() => { if (form.advanceBill === '') upd('advanceBill', '0') }}
                        onFocus={() => { if (form.advanceBill === '0') upd('advanceBill', '') }}
                      />
                    </div>
                  </div>

                  {/* Calculations */}
                  <div style={{ fontSize: '0.72rem', display: 'flex', flexDirection: 'column', gap: 3, paddingTop: 4, borderTop: '1px dashed var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                      <span>Trip: {formatBDT(tripTotal, 0)} | Meals: {formatBDT(mealTotal, 0)}{extraTotal > 0 ? ` | Extra: ${formatBDT(extraTotal, 0)}` : ''}{mileage > 0 ? ` | Mileage: ${formatBDT(mileage, 0)}` : ''}</span>
                    </div>
                    {advanceAmt > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--danger)' }}>
                        <span>Advance:</span>
                        <span>- {formatBDT(advanceAmt, 2)}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 3, borderTop: '1px solid var(--border)' }}>
                      <span style={{ fontWeight: 700 }}>Net Due:</span>
                      <span style={{ fontSize: '0.95rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--accent)' }}>
                        {formatBDT(due, 2)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Desktop CTA */}
                <div style={{ flexShrink: 0, marginBottom: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setStep(2)}
                    disabled={!form.purpose.trim()}
                    style={{ width: '100%', height: 36, justifyContent: 'center', gap: 5, fontSize: '0.82rem', fontWeight: 700 }}
                  >
                    {t('Review & Submit')} <ChevronRight size={14} />
                  </button>
                </div>

                {/* Submission note */}
                <div style={{
                  padding: '7px 9px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  fontSize: '0.67rem',
                  color: 'var(--text-muted)',
                  lineHeight: 1.45,
                  flexShrink: 0
                }}>
                  <strong style={{ color: 'var(--text-secondary)', display: 'block', marginBottom: 2 }}>Submission Note:</strong>
                  Verify routes and meal allowance before submission. Keep physical or digital receipts for hotel and extra costs.
                </div>
              </div>
            </div>

            {/* ─────── MOBILE VIEW (Tabbed & Cards) ─────── */}
            <div className="claim-mobile-only" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
              
              {/* Mobile Tab Switcher */}
              <div className="claim-mobile-tabs">
                <button
                  type="button"
                  className={`claim-mobile-tab-btn ${mobileTab === 'trips' ? 'active' : ''}`}
                  onClick={() => setMobileTab('trips')}
                >
                  <MapPin size={12} /> Trips ({rows.length})
                </button>
                <button
                  type="button"
                  className={`claim-mobile-tab-btn ${mobileTab === 'meals' ? 'active' : ''}`}
                  onClick={() => setMobileTab('meals')}
                >
                  <Utensils size={12} /> Meals & Extras {activeMealsCount + extrasCount > 0 ? `(${activeMealsCount + extrasCount})` : ''}
                </button>
                <button
                  type="button"
                  className={`claim-mobile-tab-btn ${mobileTab === 'settlement' ? 'active' : ''}`}
                  onClick={() => setMobileTab('settlement')}
                >
                  <CreditCard size={12} /> {t('Settlement')}
                </button>
              </div>

              {/* Mobile Scrollable Viewport */}
              <div className="mobile-scroll-container">
                
                {/* 1. TRIPS TAB */}
                {mobileTab === 'trips' && (
                  <>
                    {/* Purpose & Date Card */}
                    <div className="glass" style={{ padding: 10, borderRadius: 'var(--radius)' }}>
                      <div style={{ marginBottom: 8 }}>
                        <label style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 3 }}>
                          <MapPin size={11} color="var(--primary)" /> {t('Purpose of Visit')} <span style={{ color: 'var(--danger)' }}>*</span>
                        </label>
                        <input
                          className="form-input-compact"
                          style={{ height: 32, fontSize: '0.82rem' }}
                          placeholder="e.g. Client visit & system integration"
                          value={form.purpose}
                          onChange={e => upd('purpose', e.target.value)}
                        />
                      </div>

                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <div style={{ flex: 1 }}>
                          <label style={{ fontSize: '0.65rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 2 }}>
                            <Calendar size={11} color="var(--primary)" /> {t('Claim Date')}
                          </label>
                          <input
                            type="date"
                            className="form-input-compact"
                            style={{ height: 30, fontSize: '0.8rem' }}
                            value={form.claimDate}
                            onChange={e => upd('claimDate', e.target.value)}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => setShowAiBox(!showAiBox)}
                          className="btn btn-secondary btn-sm"
                          style={{
                            height: 30,
                            alignSelf: 'flex-end',
                            gap: 4,
                            padding: '0 10px',
                            background: showAiBox ? 'rgba(99,102,241,0.2)' : 'var(--bg-subtle)',
                            borderColor: showAiBox ? 'var(--primary)' : 'var(--border)',
                          }}
                        >
                          <Sparkles size={12} color="var(--accent)" />
                          <span style={{ fontSize: '0.74rem' }}>{t('AI Autofill')}</span>
                        </button>
                      </div>

                      <TripPolicyBar
                        tripType={form.tripType} cityTier={form.cityTier}
                        onChange={(k, v) => upd(k, v)}
                        rows={rows} meals={form.meals} extraCosts={extraCosts} totalBill={totalBill}
                        km={extras.km} rate={extras.rate}
                      />
                      {extrasEl}

                      {/* Mobile AI prompt drawer */}
                      {showAiBox && (
                        <div style={{
                          marginTop: 8,
                          padding: 8,
                          background: 'rgba(99,102,241,0.1)',
                          border: '1px solid rgba(99,102,241,0.3)',
                          borderRadius: 'var(--radius-sm)'
                        }}>
                          <input
                            className="form-input-compact"
                            style={{ height: 30, fontSize: '0.78rem', marginBottom: 6 }}
                            placeholder="e.g. Mohakhali to Gulshan by Rickshaw 60 Tk..."
                            value={aiInput}
                            onChange={e => setAiInput(e.target.value)}
                          />
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={handleAIParse}
                              disabled={aiLoading || !aiInput.trim()}
                              style={{ flex: 1, height: 28, fontSize: '0.74rem', justifyContent: 'center' }}
                            >
                              {aiLoading ? 'Parsing...' : 'Parse Itinerary'}
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => setShowAiBox(false)}
                              style={{ height: 28, padding: '0 8px' }}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Trips List Header */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 4px' }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                        Trip Legs ({rows.length})
                      </span>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-primary)', fontWeight: 700 }}>
                        Subtotal: {formatBDT(tripTotal, 2)}
                      </span>
                    </div>

                    {/* Trip Cards */}
                    {rows.map((r, idx) => (
                      <div key={r.id} className="trip-card">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span className="badge badge-default" style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                              Leg #{idx + 1}
                            </span>
                            <input
                              type="date"
                              className="form-input-compact"
                              style={{ height: 26, width: 120, fontSize: '0.74rem', padding: '2px 6px' }}
                              value={r.date}
                              onChange={e => updRow(r.id, 'date', e.target.value)}
                            />
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ color: 'var(--danger)', padding: 0, width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: rows.length === 1 ? 0.3 : 1 }}
                            onClick={() => rows.length > 1 && setRows(rs => rs.filter(x => x.id !== r.id))}
                            disabled={rows.length === 1}
                            title="Delete leg"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>

                        {/* From -> To */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 6, alignItems: 'center' }}>
                          <input
                            className="form-input-compact"
                            placeholder="From (e.g. Mohakhali)"
                            style={{ height: 30, fontSize: '0.8rem' }}
                            value={r.from}
                            onChange={e => updRow(r.id, 'from', e.target.value)}
                          />
                          <ArrowRight size={13} color="var(--text-muted)" />
                          <input
                            className="form-input-compact"
                            placeholder="To (e.g. Gulshan)"
                            style={{ height: 30, fontSize: '0.8rem' }}
                            value={r.to}
                            onChange={e => updRow(r.id, 'to', e.target.value)}
                          />
                        </div>

                        {/* Times & Transport */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                            <input
                              type="time"
                              className="form-input-compact"
                              style={{ height: 28, fontSize: '0.74rem', padding: '2px 4px' }}
                              value={r.timeFrom}
                              onChange={e => updRow(r.id, 'timeFrom', e.target.value)}
                            />
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>-</span>
                            <input
                              type="time"
                              className="form-input-compact"
                              style={{ height: 28, fontSize: '0.74rem', padding: '2px 4px' }}
                              value={r.timeTo}
                              onChange={e => updRow(r.id, 'timeTo', e.target.value)}
                            />
                          </div>
                          <input
                            list="transport-opts"
                            className="form-input-compact"
                            placeholder={t('Transport')}
                            style={{ height: 28, fontSize: '0.74rem' }}
                            value={r.transport}
                            onChange={e => updRow(r.id, 'transport', e.target.value)}
                          />
                        </div>

                        {/* Amount & Remark */}
                        <div style={{ display: 'grid', gridTemplateColumns: '100px 1fr', gap: 6, alignItems: 'center' }}>
                          <div style={{ position: 'relative' }}>
                            <span style={{ position: 'absolute', left: 7, top: '50%', transform: 'translateY(-50%)', fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>Tk</span>
                            <input
                              type="number"
                              className="form-input-compact"
                              style={{ height: 28, paddingLeft: 24, fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-primary)' }}
                              min="0"
                              step="1"
                              value={r.amount}
                              onChange={e => updRow(r.id, 'amount', e.target.value)}
                              onBlur={() => { if (r.amount === '') updRow(r.id, 'amount', '0') }}
                              onFocus={() => { if (r.amount === '0') updRow(r.id, 'amount', '') }}
                            />
                          </div>
                          <input
                            className="form-input-compact"
                            placeholder="Remark (optional)"
                            style={{ height: 28, fontSize: '0.74rem' }}
                            value={r.remark}
                            onChange={e => updRow(r.id, 'remark', e.target.value)}
                          />
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setRows(rs => [...rs, newRow()])}
                      style={{ width: '100%', height: 34, justifyContent: 'center', gap: 5, fontSize: '0.78rem', borderRadius: 'var(--radius)' }}
                    >
                      <Plus size={13} color="var(--primary)" /> Add Another Trip Leg
                    </button>
                  </>
                )}

                {/* 2. MEALS & EXTRAS TAB */}
                {mobileTab === 'meals' && (
                  <>
                    {/* Meals Card */}
                    <div className="glass" style={{ padding: 10, borderRadius: 'var(--radius)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <Utensils size={13} color="var(--warning)" />
                          <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>Daily Meals Allowance</span>
                        </div>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--warning)' }}>
                          {formatBDT(mealTotal, 2)}
                        </span>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: activeMealsCount ? 8 : 0 }}>
                        {[
                          { id: 'Breakfast', label: 'Bfast', icon: Coffee },
                          { id: 'Lunch', label: 'Lunch', icon: Utensils },
                          { id: 'Dinner', label: 'Dinner', icon: Moon },
                        ].map(m => {
                          const isSel = form.meals[m.id]?.selected
                          return (
                            <button
                              type="button"
                              key={m.id}
                              onClick={() => upd('meals', { ...form.meals, [m.id]: { ...form.meals[m.id], selected: !isSel } })}
                              style={{
                                padding: '6px 4px',
                                borderRadius: 'var(--radius-sm)',
                                border: `1px solid ${isSel ? 'var(--warning)' : 'var(--border)'}`,
                                background: isSel ? 'rgba(245,158,11,0.15)' : 'var(--bg-subtle)',
                                color: isSel ? '#b45309' : 'var(--text-secondary)',
                                fontSize: '0.74rem',
                                fontWeight: isSel ? 700 : 500,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                              }}
                            >
                              <m.icon size={11} color={isSel ? 'var(--warning)' : 'currentColor'} />
                              {m.label}
                            </button>
                          )
                        })}
                      </div>

                      {activeMealsCount > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6, borderTop: '1px dashed rgba(245,158,11,0.2)' }}>
                          {['Breakfast', 'Lunch', 'Dinner'].map(m => form.meals[m]?.selected && (
                            <div key={m} style={{ display: 'grid', gridTemplateColumns: '85px 1fr', gap: 6, alignItems: 'center' }}>
                              <div style={{ position: 'relative' }}>
                                <span style={{ position: 'absolute', left: 6, top: '50%', transform: 'translateY(-50%)', fontSize: '0.7rem', color: 'var(--text-muted)' }}>Tk</span>
                                <input
                                  type="number"
                                  className="form-input-compact"
                                  style={{ height: 28, paddingLeft: 22, fontSize: '0.76rem', fontWeight: 600 }}
                                  value={form.meals[m].amount}
                                  onChange={e => upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: e.target.value } })}
                                  onBlur={() => { if (form.meals[m].amount === '') upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: '0' } }) }}
                                  onFocus={() => { if (form.meals[m].amount === '0') upd('meals', { ...form.meals, [m]: { ...form.meals[m], amount: '' } }) }}
                                />
                              </div>
                              <input
                                type="text"
                                className="form-input-compact"
                                placeholder={`${m} note / remark`}
                                style={{ height: 28, fontSize: '0.76rem' }}
                                value={form.meals[m].remark || ''}
                                onChange={e => upd('meals', { ...form.meals, [m]: { ...form.meals[m], remark: e.target.value } })}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Extra Costs Card */}
                    <div className="glass" style={{ padding: 10, borderRadius: 'var(--radius)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <Receipt size={13} color="var(--primary)" />
                          <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>Extra Costs (Hotel, Courier, etc.)</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary)' }}>
                            {formatBDT(extraTotal, 2)}
                          </span>
                          <button
                            type="button"
                            onClick={addExtraCost}
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '2px 6px', height: 22, fontSize: '0.7rem', gap: 2, color: 'var(--primary)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 4 }}
                          >
                            <Plus size={10} /> Add
                          </button>
                        </div>
                      </div>

                      {extraCosts.length === 0 ? (
                        <div style={{ padding: '10px 0', textAlign: 'center', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          No extra costs added. Tap "+ Add" above for hotel, courier, or toll charges.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {extraCosts.map((c) => (
                            <div key={c.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 6, borderRadius: 'var(--radius-sm)', background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 85px 22px', gap: 6, alignItems: 'center' }}>
                                <input
                                  type="text"
                                  className="form-input-compact"
                                  placeholder="Cost Name (e.g. Hotel)"
                                  style={{ height: 26, fontSize: '0.75rem' }}
                                  value={c.name}
                                  onChange={e => updExtraCost(c.id, 'name', e.target.value)}
                                />
                                <div style={{ position: 'relative' }}>
                                  <span style={{ position: 'absolute', left: 5, top: '50%', transform: 'translateY(-50%)', fontSize: '0.68rem', color: 'var(--text-muted)' }}>Tk</span>
                                  <input
                                    type="number"
                                    className="form-input-compact"
                                    placeholder="0"
                                    style={{ height: 26, paddingLeft: 20, fontSize: '0.75rem', fontWeight: 600 }}
                                    value={c.amount}
                                    onChange={e => updExtraCost(c.id, 'amount', e.target.value)}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeExtraCost(c.id)}
                                  className="btn btn-ghost"
                                  style={{ padding: 0, width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)' }}
                                  title="Remove"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                              <input
                                type="text"
                                className="form-input-compact"
                                placeholder="Remarks / Note (optional)"
                                style={{ height: 24, fontSize: '0.72rem', color: 'var(--text-secondary)' }}
                                value={c.remarks}
                                onChange={e => updExtraCost(c.id, 'remarks', e.target.value)}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}

                {/* 3. SETTLEMENT TAB */}
                {mobileTab === 'settlement' && (
                  <div className="glass" style={{ padding: 12, borderRadius: 'var(--radius)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 8 }}>
                      <CreditCard size={14} color="var(--success)" />
                      <span style={{ fontSize: '0.82rem', fontWeight: 700 }}>Advance Bill & Settlement</span>
                    </div>

                    <div style={{ marginBottom: 10 }}>
                      <label style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginBottom: 3, display: 'block' }}>
                        Advance Bill Received (Tk)
                      </label>
                      <div style={{ position: 'relative' }}>
                        <span style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontSize: '0.75rem' }}>Tk</span>
                        <input
                          type="number"
                          className="form-input-compact"
                          style={{ height: 32, paddingLeft: 26, fontSize: '0.85rem', fontWeight: 700 }}
                          min="0"
                          step="1"
                          value={form.advanceBill}
                          onChange={e => upd('advanceBill', e.target.value)}
                          onBlur={() => { if (form.advanceBill === '') upd('advanceBill', '0') }}
                          onFocus={() => { if (form.advanceBill === '0') upd('advanceBill', '') }}
                        />
                      </div>
                    </div>

                    {/* Breakdown */}
                    <div style={{ fontSize: '0.76rem', display: 'flex', flexDirection: 'column', gap: 5, paddingTop: 8, borderTop: '1px dashed var(--border)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                        <span>Trip Total:</span>
                        <span>{formatBDT(tripTotal, 2)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                        <span>Meals Total:</span>
                        <span>{formatBDT(mealTotal, 2)}</span>
                      </div>
                      {extraTotal > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                          <span>Extra Costs:</span>
                          <span>{formatBDT(extraTotal, 2)}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                        <span>Total Claim:</span>
                        <span style={{ fontWeight: 700 }}>{formatBDT(totalBill, 2)}</span>
                      </div>
                      {advanceAmt > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--danger)' }}>
                          <span>Advance Deducted:</span>
                          <span>- {formatBDT(advanceAmt, 2)}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                        <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>Net Payable Due:</span>
                        <span style={{ fontSize: '1.15rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--accent)' }}>
                          {formatBDT(due, 2)}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'right' }}>
                        {toWords(Math.abs(due))} {due < 0 ? 'Excess' : 'Taka Only'}
                      </div>
                    </div>
                  </div>
                )}

              </div>

              {/* Mobile Sticky Bottom Action Bar */}
              <div className="claim-mobile-bottom-bar">
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontSize: '0.6rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {t('Net Due')}
                  </span>
                  <span style={{ fontSize: '0.92rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--accent)' }}>
                    {formatBDT(due, 2)}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {mobileTab === 'trips' && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setMobileTab('meals')}
                      style={{ height: 34, padding: '0 14px', fontSize: '0.78rem', gap: 4 }}
                    >
                      Next: Meals <ChevronRight size={14} />
                    </button>
                  )}
                  {mobileTab === 'meals' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setMobileTab('trips')}
                        style={{ height: 34, padding: '0 8px', fontSize: '0.74rem' }}
                      >
                        <ChevronLeft size={13} /> Back
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setMobileTab('settlement')}
                        style={{ height: 34, padding: '0 14px', fontSize: '0.78rem', gap: 4 }}
                      >
                        Next: Settlement <ChevronRight size={14} />
                      </button>
                    </>
                  )}
                  {mobileTab === 'settlement' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setMobileTab('meals')}
                        style={{ height: 34, padding: '0 8px', fontSize: '0.74rem' }}
                      >
                        <ChevronLeft size={13} /> Back
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!form.purpose.trim()}
                        onClick={() => setStep(2)}
                        style={{ height: 34, padding: '0 16px', fontSize: '0.78rem', gap: 5, fontWeight: 700 }}
                      >
                        {t('Review & Submit')} <ChevronRight size={14} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>

          </motion.div>
        )}

        {/* ════════════ STEP 2: REVIEW WORKSPACE ════════════ */}
        {step === 2 && (
          <motion.div
            key="step2"
            initial={{ opacity: 0, scale: 0.998 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.998 }}
            transition={{ duration: 0.12 }}
            style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
          >
            {/* ─────── DESKTOP VIEW (2 Columns) ─────── */}
            <div className="claim-review-grid claim-desktop-only">
              {/* LEFT PANEL: Detailed Summary Tables */}
              <div className="glass" style={{
                display: 'flex',
                flexDirection: 'column',
                borderRadius: 'var(--radius-lg)',
                padding: '10px 12px',
                minHeight: 0,
                overflow: 'hidden'
              }}>
                
                {/* Info Strip */}
                <div className="claim-review-info-strip" style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  marginBottom: 8
                }}>
                  <div>
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Employee')}</div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{form.employeeName}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Staff ID / Dept</div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{form.employeeId} ({form.department})</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Claim Date')}</div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{form.claimDate}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Purpose')}</div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={form.purpose}>
                      {form.purpose}
                    </div>
                  </div>
                </div>

                {/* Table Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5, flexShrink: 0 }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                    Itinerary Breakdown ({rows.length} {rows.length === 1 ? 'trip' : 'trips'})
                  </span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-primary)', fontWeight: 600 }}>
                    Trip Subtotal: {formatBDT(tripTotal, 2)}
                  </span>
                </div>

                {/* Table Scroll */}
                <div className="table-compact-scroll" style={{ border: '1px solid var(--border)', background: 'var(--bg-subtle)' }}>
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 90 }}>{t('Date')}</th>
                        <th>Route (From → To)</th>
                        <th style={{ width: 100 }}>{t('Time')}</th>
                        <th style={{ width: 100 }}>{t('Transport')}</th>
                        <th style={{ width: 90 }}>{t('Amount')}</th>
                        <th>{t('Remark')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(r => (
                        <tr key={r.id}>
                          <td style={{ color: 'var(--text-secondary)', fontSize: '0.76rem' }}>{r.date || '—'}</td>
                          <td style={{ fontWeight: 600, fontSize: '0.8rem' }}>
                            {r.from && r.to ? `${r.from} → ${r.to}` : (r.from || r.to || '—')}
                          </td>
                          <td style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            {r.timeFrom || r.timeTo ? `${r.timeFrom || ''} - ${r.timeTo || ''}` : '—'}
                          </td>
                          <td style={{ fontSize: '0.76rem' }}>{r.transport || '—'}</td>
                          <td style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.8rem' }}>
                            {formatBDT(parseFloat(r.amount || 0), 2)}
                          </td>
                          <td style={{ color: 'var(--text-secondary)', fontSize: '0.75rem' }}>{r.remark || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Meals Summary */}
                {activeMealsCount > 0 && (
                  <div style={{ marginTop: 6, padding: '6px 10px', borderRadius: 'var(--radius-sm)', background: 'rgba(245,158,11,0.04)', border: '1px solid rgba(245,158,11,0.2)', flexShrink: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--warning)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Utensils size={11} /> Meals Allowance
                      </span>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--warning)' }}>
                        {formatBDT(mealTotal, 2)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {['Breakfast', 'Lunch', 'Dinner'].map(m => form.meals[m]?.selected && (
                        <div key={m} style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: '0.72rem' }}>
                          <strong>{m}:</strong> {formatBDT(parseFloat(form.meals[m].amount || 0), 2)}
                          {form.meals[m].remark && <span style={{ color: 'var(--text-secondary)', marginLeft: 3 }}>({form.meals[m].remark})</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Extra Costs Summary */}
                {extraCosts.some(c => parseFloat(c.amount) > 0 || (c.name && c.name.trim())) && (
                  <div style={{ marginTop: 6, padding: '6px 10px', borderRadius: 'var(--radius-sm)', background: 'rgba(59,130,246,0.04)', border: '1px solid rgba(59,130,246,0.2)', flexShrink: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Receipt size={11} /> {t('Extra Costs')}
                      </span>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--primary)' }}>
                        {formatBDT(extraTotal, 2)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {extraCosts.filter(c => parseFloat(c.amount) > 0 || (c.name && c.name.trim())).map(c => (
                        <div key={c.id} style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: '0.72rem' }}>
                          <strong>{c.name || 'Extra Cost'}:</strong> {formatBDT(parseFloat(c.amount || 0), 2)}
                          {c.remarks && <span style={{ color: 'var(--text-secondary)', marginLeft: 3 }}>({c.remarks})</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT PANEL: Financial Summary & Actions */}
              <div className="glass" style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                borderRadius: 'var(--radius-lg)',
                padding: '12px 14px',
                minHeight: 0
              }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                    <div style={{ width: 26, height: 26, borderRadius: 6, background: 'rgba(16,185,129,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <CheckCircle2 size={14} color="var(--success)" />
                    </div>
                    <div>
                      <h3 style={{ fontSize: '0.88rem', fontWeight: 700, margin: 0 }}>Claim Summary</h3>
                      <p style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>Ready for submission</p>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                    <div style={{ padding: '8px 10px', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.25)', borderRadius: 'var(--radius-sm)' }}>
                      <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Total Claim Bill')}</div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--text-primary)' }}>{formatBDT(totalBill, 2)}</div>
                    </div>

                    <div style={{ padding: '8px 10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 'var(--radius-sm)' }}>
                      <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Advance Received')}</div>
                      <div style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--danger)' }}>{formatBDT(advanceAmt, 2)}</div>
                    </div>

                    <div style={{ padding: '10px 10px', background: 'rgba(99,102,241,0.12)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 'var(--radius-sm)' }}>
                      <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Net Payable Due')}</div>
                      <div style={{ fontSize: '1.25rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                        {formatBDT(due, 2)}
                      </div>
                      <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', fontStyle: 'italic', marginTop: 2 }}>
                        {toWords(Math.abs(due))} {due < 0 ? '(Excess)' : 'Taka Only'}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handlePreviewPDF}
                    style={{ width: '100%', height: 32, justifyContent: 'center', gap: 5, fontSize: '0.78rem' }}
                  >
                    <FileDown size={14} /> Preview PDF
                  </button>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setStep(1)}
                      style={{ flex: 1, height: 34, justifyContent: 'center', gap: 3, fontSize: '0.78rem' }}
                    >
                      <ChevronLeft size={14} /> {t('Edit')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleSubmit}
                      disabled={submitting}
                      style={{ flex: 1.5, height: 34, justifyContent: 'center', gap: 5, fontSize: '0.78rem' }}
                    >
                      {submitting ? <div className="spinner" style={{ width: 12, height: 12 }} /> : <Check size={14} />}
                      {submitting ? 'Submitting...' : 'Submit Claim'}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* ─────── MOBILE VIEW (Step 2) ─────── */}
            <div className="claim-mobile-only" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <div className="mobile-scroll-container">
                
                {/* Employee & Purpose Card */}
                <div className="glass" style={{ padding: 10, borderRadius: 'var(--radius)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>{form.employeeName}</span>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{form.claimDate}</span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                    {form.employeeId} • {form.department}
                  </div>
                  <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-primary)', borderTop: '1px solid var(--border)', paddingTop: 4 }}>
                    <strong>Purpose:</strong> {form.purpose}
                  </div>
                </div>

                {/* Itinerary Summary */}
                <div className="glass" style={{ padding: 10, borderRadius: 'var(--radius)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: '0.76rem', fontWeight: 700 }}>
                      Itinerary Breakdown ({rows.length})
                    </span>
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-primary)', fontWeight: 700 }}>
                      {formatBDT(tripTotal, 2)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {rows.map((r, i) => (
                      <div key={r.id} style={{ padding: '6px 8px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: '0.74rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, marginBottom: 2 }}>
                          <span>{r.from || 'Start'} → {r.to || 'End'}</span>
                          <span style={{ color: 'var(--text-primary)' }}>{formatBDT(parseFloat(r.amount || 0), 2)}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', fontSize: '0.68rem' }}>
                          <span>{r.date} • {r.transport || 'Transport'}</span>
                          {r.remark && <span>{r.remark}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Meals & Extras Review if any */}
                {(activeMealsCount > 0 || extrasCount > 0) && (
                  <div className="glass" style={{ padding: 10, borderRadius: 'var(--radius)' }}>
                    {activeMealsCount > 0 && (
                      <div style={{ marginBottom: extrasCount > 0 ? 8 : 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', fontWeight: 700, color: 'var(--warning)', marginBottom: 4 }}>
                          <span>Meals Allowance</span>
                          <span>{formatBDT(mealTotal, 2)}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {['Breakfast', 'Lunch', 'Dinner'].map(m => form.meals[m]?.selected && (
                            <span key={m} style={{ padding: '2px 6px', borderRadius: 4, background: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: '0.7rem' }}>
                              {m}: {formatBDT(parseFloat(form.meals[m].amount || 0), 0)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {extrasCount > 0 && (
                      <div style={{ borderTop: activeMealsCount > 0 ? '1px dashed var(--border)' : 'none', paddingTop: activeMealsCount > 0 ? 6 : 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', fontWeight: 700, color: 'var(--primary)', marginBottom: 4 }}>
                          <span>{t('Extra Costs')}</span>
                          <span>{formatBDT(extraTotal, 2)}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {extraCosts.filter(c => parseFloat(c.amount) > 0 || (c.name && c.name.trim())).map(c => (
                            <span key={c.id} style={{ padding: '2px 6px', borderRadius: 4, background: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: '0.7rem' }}>
                              {c.name || 'Extra'}: {formatBDT(parseFloat(c.amount || 0), 0)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Financial Summary Cards */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ padding: '8px 10px', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.25)', borderRadius: 'var(--radius-sm)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Total Claim:</span>
                    <span style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>{formatBDT(totalBill, 2)}</span>
                  </div>

                  <div style={{ padding: '8px 10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 'var(--radius-sm)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Advance:</span>
                    <span style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--danger)' }}>{formatBDT(advanceAmt, 2)}</span>
                  </div>

                  <div style={{ padding: '10px 10px', background: 'rgba(99,102,241,0.12)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 'var(--radius-sm)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Net Payable Due:</span>
                      <span style={{ fontSize: '1.2rem', fontWeight: 600, color: due < 0 ? 'var(--danger)' : 'var(--primary)' }}>{formatBDT(due, 2)}</span>
                    </div>
                    <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', fontStyle: 'italic', marginTop: 2, textAlign: 'right' }}>
                      {toWords(Math.abs(due))} {due < 0 ? '(Excess)' : 'Taka Only'}
                    </div>
                  </div>
                </div>

              </div>

              {/* Mobile Fixed Bottom Action Bar */}
              <div className="claim-mobile-bottom-bar">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setStep(1)}
                  style={{ height: 36, padding: '0 10px', fontSize: '0.76rem', gap: 3 }}
                >
                  <ChevronLeft size={13} /> {t('Edit')}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handlePreviewPDF}
                  style={{ height: 36, padding: '0 10px', fontSize: '0.76rem', gap: 4 }}
                >
                  <FileDown size={13} /> PDF
                </button>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleSubmit}
                  disabled={submitting}
                  style={{ height: 36, padding: '0 14px', fontSize: '0.78rem', gap: 4, fontWeight: 700 }}
                >
                  {submitting ? <div className="spinner" style={{ width: 12, height: 12 }} /> : <Check size={14} />}
                  {submitting ? 'Submitting...' : 'Submit Claim'}
                </button>
              </div>
            </div>

          </motion.div>
        )}

      </AnimatePresence>

      {/* Transport autocomplete datalist */}
      <datalist id="transport-opts">
        <option value="Rickshaw" />
        <option value="CNG" />
        <option value="Bus" />
        <option value="Metro Rail" />
        <option value="Bike / Pathao" />
        <option value="Uber / Car" />
        <option value="Train" />
        <option value="Launch / Ferry" />
        <option value="Air / Flight" />
      </datalist>

      {/* PDF Document Preview Modal */}
      {showPdfModal && (
        <PDFPreviewModal
          claim={{
            ...form,
            itinerary: rows,
            dinner: mealTotal,
            advanceBill: advanceAmt,
            extra_costs: extraCosts,
            totalBill,
            due,
            createdAt: new Date(),
            notes: JSON.stringify(form.meals),
          }}
          onClose={() => setShowPdfModal(false)}
        />
      )}

    </div>
  )
}
