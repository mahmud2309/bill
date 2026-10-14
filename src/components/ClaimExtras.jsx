import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { Car, Paperclip, Upload, X, ScanText, Plus, AlertTriangle, Plane, Wallet } from 'lucide-react'
import { formatBDT, formatDate } from '../utils/format'
import { toNum, round2 } from '../utils/claimTotals'
import { uploadReceipt, removeReceipt, ocrReceipt, RECEIPT_TYPES } from '../utils/receipts'

// Mileage, travel-request / cash-advance links and receipts for the claim form.
// value = { km, rate, requestId, advanceId }; receipts live in the parent so they
// can be attached to the claim after it is inserted.
export default function ClaimExtras({ value, onChange, receipts, setReceipts, policy, onAddExtra, onAdvance, onClaimDate, ownerId, keepAdvanceId }) {
  const { user, profile } = useAuth()
  const owner = ownerId || user?.id
  const canUpload = owner === user?.id
  const [requests, setRequests] = useState([])
  const [advances, setAdvances] = useState([])
  const [err, setErr] = useState('')
  const fileRef = useRef(null)
  const policyRate = policy?.per_km_rate ?? null
  const effRate = toNum(value.rate) || toNum(policyRate)
  const mileage = round2(toNum(value.km) * effRate)
  const overCap = policyRate != null && toNum(value.km) > 0 && toNum(value.rate) > policyRate

  useEffect(() => {
    if (!owner) return
    supabase.from('travel_requests').select('id, purpose, destination, start_date, end_date, status').eq('user_id', owner).eq('status', 'approved').order('start_date', { ascending: false })
      .then(({ data }) => setRequests(data || []))
    supabase.from('cash_advances').select('id, amount, issued_on, request_id, status, reference').eq('user_id', owner).order('issued_on', { ascending: false })
      .then(({ data }) => setAdvances((data || []).filter(a => a.status === 'outstanding' || a.id === keepAdvanceId)))
  }, [owner, keepAdvanceId])

  const patch = (id, p) => setReceipts(rs => rs.map(r => (r.id === id || r.tmpId === id) ? { ...r, ...p } : r))

  const onFiles = async (files) => {
    setErr('')
    for (const file of [...files]) {
      const tmpId = crypto.randomUUID()
      setReceipts(rs => [...rs, { tmpId, file_name: file.name, uploading: true }])
      try {
        const row = await uploadReceipt(file, { orgId: profile.org_id, userId: user.id })
        patch(tmpId, { ...row, uploading: false, ocr: 'running', progress: 0 })
        ocrReceipt(file, p => patch(tmpId, { progress: p }))
          .then(res => patch(tmpId, res ? { ocr: 'done', ocr_amount: res.amount, ocr_date: res.date, ocr_vendor: res.vendor, ocr_text: res.text } : { ocr: 'skipped' }))
          .catch(() => patch(tmpId, { ocr: 'failed' }))
      } catch (e) {
        setReceipts(rs => rs.filter(r => r.tmpId !== tmpId)); setErr(e.message || 'Upload failed')
      }
    }
  }

  const remove = async (r) => { setReceipts(rs => rs.filter(x => x !== r)); if (r.id) await removeReceipt(r) }

  const pickAdvance = (id) => {
    onChange('advanceId', id)
    const a = advances.find(x => x.id === id)
    onAdvance(a ? a.amount : 0)
    if (a?.request_id && !value.requestId) onChange('requestId', a.request_id)
  }

  const box = { border: '1px solid var(--border)', borderRadius: 10, padding: 12, background: 'var(--surface, #fff)', minWidth: 0 }
  const head = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--text-secondary, #475569)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '.05em' }
  const inp = { height: 32, fontSize: '0.82rem', padding: '0 8px' }
  const sel = { ...inp, padding: '0 28px 0 8px' }

  return (
    <div className="claim-extras" style={{ display: 'grid', gridTemplateColumns: 'minmax(200px,1fr) minmax(220px,1.1fr) minmax(300px,1.6fr)', gap: 10, marginTop: 8 }}>
      <div style={box}>
        <div style={head}><Car size={13} />{t('Mileage')}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ fontSize: 11.5 }} className="text-muted">{t('Distance (km)')}
            <input className="form-input" style={inp} type="number" min="0" step="0.1" inputMode="decimal" value={value.km} onChange={e => onChange('km', e.target.value)} placeholder="0" />
          </label>
          <label style={{ fontSize: 11.5 }} className="text-muted">{t('Rate (৳/km)')}
            <input className="form-input" style={inp} type="number" min="0" step="0.5" inputMode="decimal" value={value.rate} onChange={e => onChange('rate', e.target.value)} placeholder={policyRate != null ? String(policyRate) : '0'} />
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 12.5 }}>
          <span className="text-muted">{policyRate != null ? `Policy cap ৳${policyRate}/km` : 'No per-km cap set'}</span>
          <span className="tabular" style={{ fontWeight: 600 }}>{formatBDT(mileage, 2)}</span>
        </div>
        {overCap && <div className="flag flag-warn" style={{ marginTop: 6 }}><AlertTriangle size={12} />Above cap — will be flagged</div>}
      </div>

      <div style={box}>
        <div style={head}><Plane size={13} />Trip &amp; advance</div>
        <select className="form-select" style={sel} value={value.requestId || ''} onChange={e => {
          onChange('requestId', e.target.value)
          const r = requests.find(x => x.id === e.target.value); if (r) onClaimDate?.(r.start_date)
        }} aria-label="Travel request">
          <option value="">{t('No pre-approved trip')}</option>
          {requests.map(r => <option key={r.id} value={r.id}>{r.destination} · {formatDate(r.start_date)} — {r.purpose}</option>)}
        </select>
        <select className="form-select" style={{ ...sel, marginTop: 8 }} value={value.advanceId || ''} onChange={e => pickAdvance(e.target.value)} aria-label="Cash advance">
          <option value="">{t('No cash advance')}</option>
          {advances.map(a => <option key={a.id} value={a.id}>{formatBDT(a.amount)} advance · {formatDate(a.issued_on)}{a.reference ? ` · ${a.reference}` : ''}</option>)}
        </select>
        <div className="text-muted" style={{ fontSize: 11.5, marginTop: 6, display: 'flex', gap: 4, alignItems: 'center' }}><Wallet size={11} />
          {value.advanceId ? 'Advance is deducted and settled when this claim is paid.' : `${requests.length} approved trip(s), ${advances.length} open advance(s)`}
        </div>
      </div>

      <div style={{ ...box, gridColumn: 'span 1' }}
        onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (canUpload) onFiles(e.dataTransfer.files) }}>
        <div style={{ ...head, justifyContent: 'space-between' }}>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Paperclip size={13} />{t('Receipts')}</span>
          {canUpload && <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}><Upload size={12} />{t('Upload')}</button>}
        </div>
        <input ref={fileRef} type="file" hidden multiple accept={RECEIPT_TYPES.join(',')} capture="environment" onChange={e => { onFiles(e.target.files); e.target.value = '' }} />
        {receipts.length === 0 && <div className="text-muted" style={{ fontSize: 12, padding: '6px 0' }}>Drop photos or PDFs here. Amount, date and vendor are read automatically.</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {receipts.map(r => (
            <div key={r.id || r.tmpId} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 8, fontSize: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ScanText size={12} color="var(--primary)" />
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>{r.file_name}</span>
                {r.uploading ? <span className="text-muted">uploading…</span> : r.ocr === 'running' ? <span className="text-muted">reading {Math.round((r.progress || 0) * 100)}%</span> : null}
                {(canUpload || !r.id) && <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 2 }} onClick={() => remove(r)} aria-label="Remove receipt"><X size={12} /></button>}
              </div>
              {r.seenBefore && <div className="flag flag-bad" style={{ marginTop: 6 }}><AlertTriangle size={11} />{t('This exact file was uploaded before')}</div>}
              {!r.uploading && r.ocr !== 'running' && (
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.5fr) minmax(0,.9fr) minmax(0,1.2fr) auto', gap: 4, marginTop: 6 }}>
                  <input className="form-input" style={{ height: 28, fontSize: 12, padding: '0 6px', minWidth: 0 }} placeholder="Vendor" value={r.ocr_vendor || ''} onChange={e => patch(r.id, { ocr_vendor: e.target.value })} />
                  <input className="form-input" style={{ height: 28, fontSize: 12, padding: '0 6px', minWidth: 0 }} placeholder={t('Amount')} type="number" value={r.ocr_amount ?? ''} onChange={e => patch(r.id, { ocr_amount: e.target.value === '' ? null : e.target.value })} />
                  <input className="form-input" style={{ height: 28, fontSize: 12, padding: '0 6px', minWidth: 0 }} type="date" value={r.ocr_date || ''} onChange={e => patch(r.id, { ocr_date: e.target.value || null })} />
                  <button type="button" className="btn btn-secondary btn-sm" title="Add as extra cost" disabled={!toNum(r.ocr_amount) || r.added}
                    onClick={() => { onAddExtra(r.ocr_vendor || 'Receipt', String(r.ocr_amount)); patch(r.id, { added: true }) }}><Plus size={12} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
        {err && <div className="flag flag-bad" style={{ marginTop: 6 }}>{err}</div>}
      </div>
    </div>
  )
}
