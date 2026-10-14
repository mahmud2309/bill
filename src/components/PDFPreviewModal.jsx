import { useState } from 'react'
import { X, Download, Printer, FileText, CheckCircle2, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'
import { generateClaimPDF } from '../utils/pdfGenerator'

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

function fmtDate(s) {
  if (!s) return ''
  const parts = String(s).split('T')[0].split('-')
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`
  }
  return s
}

export default function PDFPreviewModal({ claim, onClose }) {
  const [downloading, setDownloading] = useState(false)
  const [zoom, setZoom] = useState(100)

  if (!claim) return null

  // Normalize data
  const employeeName = claim.employeeName || claim.employee_name || 'Staff'
  const employeeId = claim.employeeId || claim.employee_id || 'N/A'
  const designation = claim.designation || 'Staff'
  const department = claim.department || ''
  const purpose = claim.purpose || 'Official Visit'
  const claimDate = claim.claimDate || claim.claim_date || new Date().toISOString().split('T')[0]
  const itinerary = Array.isArray(claim.itinerary) ? claim.itinerary : []

  // Extra Costs
  const extraCosts = Array.isArray(claim.extra_costs)
    ? claim.extra_costs
    : (Array.isArray(claim.extraCosts) ? claim.extraCosts : [])
  const extraTotal = extraCosts.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0)

  // Meals data
  let mealsData = {}
  try {
    if (claim.meals && typeof claim.meals === 'object') {
      mealsData = claim.meals
    } else if (claim.notes && String(claim.notes).startsWith('{')) {
      mealsData = JSON.parse(claim.notes)
    } else {
      const dinnerAmt = parseFloat(claim.dinner) || 0
      if (dinnerAmt > 0) {
        mealsData = { Dinner: { selected: true, amount: String(dinnerAmt), remark: '' } }
      }
    }
  } catch {
    const dinnerAmt = parseFloat(claim.dinner) || 0
    if (dinnerAmt > 0) {
      mealsData = { Dinner: { selected: true, amount: String(dinnerAmt), remark: '' } }
    }
  }

  const mealTotal = Object.values(mealsData).reduce((sum, m) => sum + (m?.selected ? (parseFloat(m.amount) || 0) : 0), 0)
  const tripTotal = itinerary.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0)
  const totalBill = tripTotal + mealTotal + extraTotal
  const advanceAmt = parseFloat(claim.advanceBill !== undefined ? claim.advanceBill : claim.advance_bill) || 0
  const due = totalBill - advanceAmt

  const handleZoomIn = () => setZoom(z => Math.min(130, z + 10))
  const handleZoomOut = () => setZoom(z => Math.max(70, z - 10))
  const handleResetZoom = () => setZoom(100)

  const handleDownload = async () => {
    setDownloading(true)
    try {
      await generateClaimPDF({
        ...claim,
        employeeName,
        employeeId,
        designation,
        department,
        purpose,
        claimDate,
        itinerary,
        dinner: mealTotal,
        advanceBill: advanceAmt,
        extra_costs: extraCosts,
        totalBill,
        due,
        notes: JSON.stringify(mealsData),
      }, false)
    } finally {
      setDownloading(false)
    }
  }

  const handlePrint = () => {
    const sheet = document.querySelector('.a4-document-sheet')
    if (!sheet) {
      window.print()
      return
    }

    const iframe = document.createElement('iframe')
    iframe.style.position = 'fixed'
    iframe.style.right = '0'
    iframe.style.bottom = '0'
    iframe.style.width = '0'
    iframe.style.height = '0'
    iframe.style.border = '0'
    iframe.setAttribute('title', 'Print Document Frame')
    document.body.appendChild(iframe)

    const doc = iframe.contentWindow.document
    doc.open()
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>Traveling Allowance - MM IT SOFT LTD</title>
          <style>
            @page { size: A4 portrait; margin: 8mm; }
            * {
              box-sizing: border-box;
              margin: 0;
              padding: 0;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            body {
              background: #ffffff !important;
              color: #0f172a !important;
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
              margin: 0 !important;
              padding: 0 !important;
              width: 100%;
            }
            .a4-document-sheet {
              width: 100% !important;
              max-width: 100% !important;
              margin: 0 !important;
              padding: 0 !important;
              box-shadow: none !important;
              border: none !important;
              border-radius: 0 !important;
            }
            table { width: 100%; border-collapse: collapse; }
          </style>
        </head>
        <body>
          ${sheet.outerHTML}
        </body>
      </html>
    `)
    doc.close()

    setTimeout(() => {
      iframe.contentWindow.focus()
      iframe.contentWindow.print()
      setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe)
        }
      }, 1500)
    }, 300)
  }

  return (
    <div className="pdf-modal-backdrop" onClick={onClose}>
      <div className="pdf-modal-container" onClick={e => e.stopPropagation()}>
        
        {/* Modal Top Bar */}
        <div className="pdf-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 6, background: 'rgba(0, 71, 143, 0.25)', border: '1px solid rgba(0, 71, 143, 0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <FileText size={16} color="#38bdf8" />
            </div>
            <div>
              <div style={{ fontSize: '0.88rem', fontWeight: 700, color: '#f1f5f9' }}>
                Travel Allowance Claim Preview
              </div>
              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                {employeeName} • {fmtDate(claimDate)} • Tk {due.toFixed(2)}
              </div>
            </div>
          </div>

          {/* Center Zoom Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, background: 'rgba(255,255,255,0.04)', padding: '2px 4px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.08)' }} className="hide-mobile">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleZoomOut}
              style={{ padding: '3px 6px', height: 26, color: '#94a3b8' }}
              title="Zoom out"
            >
              <ZoomOut size={13} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleResetZoom}
              style={{ padding: '3px 8px', height: 26, fontSize: '0.72rem', color: '#cbd5e1', fontWeight: 600 }}
              title="Reset zoom"
            >
              {zoom}%
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleZoomIn}
              style={{ padding: '3px 6px', height: 26, color: '#94a3b8' }}
              title="Zoom in"
            >
              <ZoomIn size={13} />
            </button>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handlePrint}
              style={{ gap: 5, fontSize: '0.78rem' }}
              title="Print document (Ctrl+P)"
            >
              <Printer size={13} /> <span className="hide-mobile">Print</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleDownload}
              disabled={downloading}
              style={{ gap: 5, fontSize: '0.78rem' }}
              title="Download PDF"
            >
              <Download size={13} /> {downloading ? 'Downloading...' : 'Download PDF'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClose}
              style={{ padding: 4, width: 28, height: 28, color: '#94a3b8' }}
              title="Close preview"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="pdf-modal-body">
          
          {/* Zoom Wrapper */}
          <div style={{
            transform: zoom !== 100 ? `scale(${zoom / 100})` : 'none',
            transformOrigin: 'top center',
            transition: 'transform 0.15s ease',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            paddingBottom: 48,
          }}>
            {/* ────── A4 DOCUMENT SHEET (MM IT SOFT LTD OFFICIAL TEMPLATE) ────── */}
            <article className="a4-document-sheet">
              
              {/* 1. BRAND HEADER */}
              <header style={{
                background: '#00478f',
                color: '#ffffff',
                padding: '20px 28px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 16
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{
                  background: '#ffffff',
                  padding: '6px 10px',
                  borderRadius: 6,
                  boxShadow: '0 4px 10px rgba(0,0,0,0.15)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: 54,
                  minHeight: 46
                }}>
                  <img
                    src="/logo.png"
                    alt="MM IT Soft Ltd"
                    style={{ height: 42, maxWidth: 80, objectFit: 'contain', display: 'block' }}
                    onError={(e) => {
                      e.target.style.display = 'none'
                      if (e.target.parentNode) {
                        e.target.parentNode.innerHTML = '<strong style="color:#00478f;font-size:11px;font-weight:900;">MM IT</strong>'
                      }
                    }}
                  />
                </div>
                <div>
                  <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '0.5px', color: '#ffffff' }}>
                    MM IT SOFT LTD
                  </h1>
                  <p style={{ margin: '3px 0 0', fontSize: 11.5, opacity: 0.92, color: 'rgba(255,255,255,0.92)' }}>
                    Haque Mansion (5th Floor), 21/1, Zigatala, Dhanmondi, Dhaka-1209
                  </p>
                </div>
              </div>

              <div style={{ textAlign: 'right' }}>
                <span style={{
                  display: 'inline-block',
                  background: '#f97316',
                  color: '#ffffff',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '1.2px',
                  padding: '5px 12px',
                  borderRadius: 4,
                  textTransform: 'uppercase'
                }}>
                  Traveling Allowance
                </span>
                <p style={{ margin: '6px 0 0', fontSize: 12, opacity: 0.92, color: '#ffffff' }}>
                  Date: {fmtDate(claimDate)}
                </p>
              </div>
            </header>

            {/* 2. EMPLOYEE & PURPOSE INFO GRID */}
            <section style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: '12px 24px',
              padding: '16px 28px',
              background: '#f8fafc',
              borderBottom: '1px solid #e2e8f0'
            }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.8px', color: '#64748b', textTransform: 'uppercase' }}>
                  Name of Employee
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a', marginTop: 2 }}>
                  {employeeName}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.8px', color: '#64748b', textTransform: 'uppercase' }}>
                  Staff ID / Department
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#0f172a', marginTop: 2 }}>
                  {employeeId} {department ? `(${department})` : ''}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.8px', color: '#64748b', textTransform: 'uppercase' }}>
                  Designation
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#0f172a', marginTop: 2 }}>
                  {designation}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.8px', color: '#64748b', textTransform: 'uppercase' }}>
                  Purpose of Visit
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#0f172a', marginTop: 2 }}>
                  {purpose}
                </div>
              </div>
            </section>

            {/* 3. TRIP ITINERARY TABLE */}
            <div style={{ padding: '20px 28px', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, color: '#0f172a' }}>
                <thead>
                  <tr>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase' }}>Date</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase' }}>From</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase', width: 65 }}>Time</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase' }}>To</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase', width: 65 }}>Time</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase' }}>Transport</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'right', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase', width: 110 }}>Amount (Taka)</th>
                    <th style={{ background: '#00478f', color: '#ffffff', textAlign: 'left', padding: '9px 10px', fontWeight: 700, border: '1px solid #cbd5e1', fontSize: 11, textTransform: 'uppercase' }}>Remark</th>
                  </tr>
                </thead>
                <tbody>
                  {itinerary.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ padding: '16px', textAlign: 'center', color: '#64748b', fontStyle: 'italic', border: '1px solid #e2e8f0' }}>
                        No itinerary legs recorded.
                      </td>
                    </tr>
                  ) : (
                    itinerary.map((r, idx) => (
                      <tr key={r.id || idx} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff' }}>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', fontWeight: 600 }}>{r.from || '—'}</td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', color: '#64748b' }}>{r.timeFrom || ''}</td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', fontWeight: 600 }}>{r.to || '—'}</td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', color: '#64748b' }}>{r.timeTo || ''}</td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0' }}>{r.transport || '—'}</td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 700 }}>
                          {parseFloat(r.amount || 0).toFixed(0)}
                        </td>
                        <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', color: '#64748b' }}>{r.remark || ''}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* 4. SUMMARY SECTION & IN-WORDS */}
            <section style={{
              padding: '0 28px 24px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 24,
              flexWrap: 'wrap'
            }}>
              {/* Left Side: In Word & Electronic Stamp */}
              <div style={{ flex: 1, minWidth: 240, paddingTop: 6 }}>
                <p style={{ margin: 0, fontSize: 13, color: '#0f172a' }}>
                  <strong>In Word:</strong>{' '}
                  <span style={{ color: '#475569', fontStyle: 'italic', fontWeight: 500 }}>
                    {toWords(Math.abs(due))} Taka only.
                  </span>
                </p>

                <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 6, color: '#10b981', fontSize: 11, fontWeight: 600 }}>
                  <CheckCircle2 size={14} /> System Verified & Formatted Document
                </div>
                <p style={{ margin: '4px 0 0', fontSize: 10.5, color: '#94a3b8' }}>
                  MM IT Soft Ltd • Internal Reimbursement Protocol
                </p>
              </div>

              {/* Right Side: Summary Box */}
              <div style={{
                width: '100%',
                maxWidth: 340,
                border: '1px solid #cbd5e1',
                borderRadius: 6,
                overflow: 'hidden',
                background: '#ffffff'
              }}>
                {/* Trip subtotal row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 12px', fontSize: 12.5, borderBottom: '1px solid #e2e8f0', color: '#475569' }}>
                  <span>Trip Subtotal</span>
                  <span style={{ fontWeight: 600, color: '#0f172a' }}>{tripTotal.toFixed(0)} Taka</span>
                </div>

                {/* Meals rows */}
                {Object.entries(mealsData).map(([meal, m]) => (
                  m?.selected && parseFloat(m.amount) > 0 && (
                    <div key={meal} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 12px', fontSize: 12.5, borderBottom: '1px solid #e2e8f0', color: '#475569' }}>
                      <span>
                        {meal} {m.remark ? <span style={{ fontSize: 11, color: '#94a3b8' }}>({m.remark})</span> : ''}
                      </span>
                      <span style={{ fontWeight: 600, color: '#0f172a' }}>{parseFloat(m.amount).toFixed(0)} Taka</span>
                    </div>
                  )
                ))}

                {/* Extra costs rows */}
                {extraCosts.map((c) => (
                  parseFloat(c.amount) > 0 && (
                    <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 12px', fontSize: 12.5, borderBottom: '1px solid #e2e8f0', color: '#475569' }}>
                      <span>
                        {c.name || 'Extra Cost'} {c.remarks ? <span style={{ fontSize: 11, color: '#94a3b8' }}>({c.remarks})</span> : ''}
                      </span>
                      <span style={{ fontWeight: 600, color: '#0f172a' }}>{parseFloat(c.amount).toFixed(0)} Taka</span>
                    </div>
                  )
                ))}

                {/* Total Bill Row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: 13, borderBottom: '1px solid #cbd5e1', background: '#e0ecf9', color: '#00478f', fontWeight: 700 }}>
                  <span>Total Bill</span>
                  <span>{totalBill.toFixed(0)} Taka</span>
                </div>

                {/* Advance Bill Row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 12px', fontSize: 12.5, borderBottom: '1px solid #cbd5e1', color: '#dc2626' }}>
                  <span>Advance Bill</span>
                  <span style={{ fontWeight: 600 }}>{advanceAmt > 0 ? `- ${advanceAmt.toFixed(0)}` : '0'} Taka</span>
                </div>

                {/* Due Row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 12px', fontSize: 14, background: '#00478f', color: '#ffffff', fontWeight: 800 }}>
                  <span>{due < 0 ? 'Excess' : 'Due Payable'}</span>
                  <span>{due.toFixed(0)} Taka</span>
                </div>
              </div>
            </section>

            {/* 5. FOOTER SIGNATURES */}
            <footer style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 32,
              padding: '28px 32px 32px',
              background: '#f8fafc',
              borderTop: '1px solid #e2e8f0'
            }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ borderBottom: '1px solid #475569', height: 42 }}></div>
                <p style={{ margin: '8px 0 0', fontWeight: 700, fontSize: 12, color: '#0f172a' }}>Prepared By</p>
                <span style={{ fontSize: 10.5, color: '#64748b' }}>{employeeName}</span>
              </div>

              <div style={{ textAlign: 'center' }}>
                <div style={{ borderBottom: '1px solid #475569', height: 42 }}></div>
                <p style={{ margin: '8px 0 0', fontWeight: 700, fontSize: 12, color: '#0f172a' }}>Checked By</p>
                <span style={{ fontSize: 10.5, color: '#64748b' }}>Accounts & HR</span>
              </div>

              <div style={{ textAlign: 'center' }}>
                <div style={{ borderBottom: '1px solid #475569', height: 42 }}></div>
                <p style={{ margin: '8px 0 0', fontWeight: 700, fontSize: 12, color: '#0f172a' }}>Approved By</p>
                <span style={{ fontSize: 10.5, color: '#64748b' }}>Managing Director</span>
              </div>
            </footer>

          </article>
        </div>

      </div>

    </div>
  </div>
  )
}
