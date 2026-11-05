import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

// Brand Colors
const COLORS = {
  primary: [0, 71, 143],
  accent: [249, 115, 22],
  stripe: [241, 245, 249],
  border: [226, 232, 240],
  text: [15, 23, 42],
  muted: [100, 116, 139],
  white: [255, 255, 255]
}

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

// Helper to load image as Base64
async function getBase64Image(url) {
  if (!url) return null
  return new Promise((resolve) => {
    const img = new Image()
    img.setAttribute('crossOrigin', 'anonymous')
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        resolve(canvas.toDataURL('image/png'))
      } catch (e) {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
}

export async function generateClaimPDF(claim, preview = false, orgData = null) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const ML = 15
  const TW = W - ML * 2

  // Dynamic Company Details from Org
  const org = orgData || claim.org || claim.organization || {}
  const companyName = org.name || claim.companyName || 'BillFlow Workspace'
  const address = org.address || claim.companyAddress || 'Official Travel & Conveyance Voucher'
  const docTitle = org.voucher_header || claim.voucherTitle || 'Traveling Allowance'
  const logoUrl = org.logo_url || '/logo.png'
  const footerNote = org.footer_note || `${companyName} • Internal Reimbursement Protocol`

  const sig1 = org.sig_prepared_title || 'Prepared By'
  const sig2 = org.sig_checked_title || 'Checked By'
  const sig3 = org.sig_verified_title || 'Verified By'
  const sig4 = org.sig_approved_title || 'Approved By'

  // 1. Header with Brand Background
  const headerH = 35
  doc.setFillColor(...COLORS.primary)
  doc.rect(0, 0, W, headerH, 'F')

  // Logo Box
  const boxW = 26
  const boxH = 20
  const boxY = 7.5
  doc.setFillColor(...COLORS.white)
  doc.roundedRect(ML, boxY, boxW, boxH, 2, 2, 'F')

  let logoLoaded = false
  if (logoUrl) {
    const logoBase64 = await getBase64Image(logoUrl)
    if (logoBase64) {
      try {
        const imgW = 20
        const imgH = 13
        doc.addImage(logoBase64, 'PNG', ML + (boxW - imgW) / 2, boxY + (boxH - imgH) / 2, imgW, imgH)
        logoLoaded = true
      } catch {
        logoLoaded = false
      }
    }
  }

  if (!logoLoaded) {
    doc.setFontSize(9)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...COLORS.primary)
    const monogram = companyName.slice(0, 4).toUpperCase()
    doc.text(monogram, ML + boxW / 2, boxY + 12, { align: 'center' })
  }

  // Company Details
  doc.setTextColor(...COLORS.white)
  doc.setFontSize(18)
  doc.setFont('helvetica', 'bold')
  const companyLines = doc.splitTextToSize(companyName, 90)
  doc.text(companyLines[0], ML + boxW + 6, 17)
  doc.setFontSize(8)
  doc.setFont('helvetica', 'normal')
  const addrLines = doc.splitTextToSize(address, 90)
  doc.text(addrLines[0] || '', ML + boxW + 6, 24)

  // Badge & Date
  const badgeW = 46
  const badgeH = 8
  doc.setFillColor(...COLORS.accent)
  doc.roundedRect(W - ML - badgeW, 10, badgeW, badgeH, 1.5, 1.5, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...COLORS.white)
  doc.text(docTitle.toUpperCase(), W - ML - badgeW / 2, 15.5, { align: 'center' })

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.text(`Date: ${fmtDate(claim.claimDate || claim.claim_date)}`, W - ML, 25, { align: 'right' })

  // 2. Info Section (Grid)
  let y = headerH + 8
  const padding = 5
  const col1W = 82
  const col2W = TW - col1W
  const col1MaxW = col1W - padding * 2
  const col2MaxW = col2W - padding * 2

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9)

  const nameVal = String(claim.employeeName || claim.employee_name || 'Staff')
  const staffVal = String(claim.employeeId || claim.employee_id || 'N/A') + (claim.department ? ` (${claim.department})` : '')
  const desigVal = String(claim.designation || 'Staff')
  const purposeVal = String(claim.purpose || 'Official Visit')

  const nameLines = doc.splitTextToSize(nameVal, col1MaxW)
  const staffLines = doc.splitTextToSize(staffVal, col2MaxW)
  const desigLines = doc.splitTextToSize(desigVal, col1MaxW)
  const purposeLines = doc.splitTextToSize(purposeVal, col2MaxW)

  const lineSpacing = 3.8
  const r1ValLines = Math.max(nameLines.length, staffLines.length, 1)
  const r2ValLines = Math.max(desigLines.length, purposeLines.length, 1)

  const r1Height = Math.max(13, 4 + r1ValLines * lineSpacing + 2.5)
  const r2Height = Math.max(13, 4 + r2ValLines * lineSpacing + 3)
  const boxHeight = r1Height + r2Height

  doc.setFillColor(...COLORS.stripe)
  doc.rect(ML, y, TW, boxHeight, 'F')
  doc.setDrawColor(...COLORS.border)
  doc.rect(ML, y, TW, boxHeight, 'S')

  // Row 1
  const r1LabelY = y + 4.5
  const r1ValY = r1LabelY + 4

  // NAME OF EMPLOYEE
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...COLORS.muted)
  doc.text('NAME OF EMPLOYEE', ML + padding, r1LabelY)
  doc.setFontSize(9)
  doc.setTextColor(...COLORS.text)
  doc.text(nameLines, ML + padding, r1ValY)

  // STAFF ID
  doc.setFontSize(7.5)
  doc.setTextColor(...COLORS.muted)
  doc.text('STAFF ID / DEPARTMENT', ML + col1W + padding, r1LabelY)
  doc.setFontSize(9)
  doc.setTextColor(...COLORS.text)
  doc.text(staffLines, ML + col1W + padding, r1ValY)

  // Row 2
  const r2LabelY = y + r1Height + 2.5
  const r2ValY = r2LabelY + 4

  // DESIGNATION
  doc.setFontSize(7.5)
  doc.setTextColor(...COLORS.muted)
  doc.text('DESIGNATION', ML + padding, r2LabelY)
  doc.setFontSize(9)
  doc.setTextColor(...COLORS.text)
  doc.text(desigLines, ML + padding, r2ValY)

  // PURPOSE OF VISIT
  doc.setFontSize(7.5)
  doc.setTextColor(...COLORS.muted)
  doc.text('PURPOSE OF VISIT', ML + col1W + padding, r2LabelY)
  doc.setFontSize(9)
  doc.setTextColor(...COLORS.text)
  doc.text(purposeLines, ML + col1W + padding, r2ValY)

  // 3. Itinerary Table
  y += boxHeight + 8
  const itinerary = Array.isArray(claim.itinerary) ? claim.itinerary : []
  const tableBody = itinerary.map(r => [
    fmtDate(r.date),
    r.from || '',
    r.timeFrom || '',
    r.to || '',
    r.timeTo || '',
    r.transport || '',
    r.amount !== '' && r.amount !== undefined ? parseFloat(r.amount).toFixed(0) : '0',
    r.remark || '',
  ])

  autoTable(doc, {
    startY: y,
    head: [['Date', 'From', 'Time', 'To', 'Time', 'Transport', 'Amount (BDT)', 'Remark']],
    body: tableBody.length ? tableBody : [['', 'No itinerary legs recorded', '', '', '', '', '0', '']],
    margin: { left: ML, right: ML },
    theme: 'grid',
    headStyles: {
      fillColor: COLORS.primary,
      textColor: COLORS.white,
      fontSize: 8,
      fontStyle: 'bold',
      halign: 'left',
      cellPadding: 2.2
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: COLORS.text,
      lineColor: COLORS.border,
      cellPadding: 2
    },
    alternateRowStyles: {
      fillColor: COLORS.stripe
    },
    columnStyles: {
      0: { cellWidth: 20 },
      1: { cellWidth: 25 },
      2: { cellWidth: 15, halign: 'center' },
      3: { cellWidth: 25 },
      4: { cellWidth: 15, halign: 'center' },
      5: { cellWidth: 22 },
      6: { cellWidth: 27, halign: 'right', fontStyle: 'bold' },
      7: { cellWidth: 31 }
    }
  })

  y = doc.lastAutoTable.finalY + 8

  // 4. Summary Section
  const summaryBoxW = 76
  const summaryX = W - ML - summaryBoxW
  const tripTotal = itinerary.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0)

  let mealsData = {}
  try {
    if (claim.meals && typeof claim.meals === 'object') {
      mealsData = claim.meals
    } else if (claim.notes && claim.notes.startsWith('{')) {
      mealsData = JSON.parse(claim.notes)
    } else {
      const dinnerAmt = parseFloat(claim.dinner) || 0
      if (dinnerAmt > 0) {
        mealsData = { Dinner: { selected: true, amount: dinnerAmt } }
      }
    }
  } catch {
    const dinnerAmt = parseFloat(claim.dinner) || 0
    if (dinnerAmt > 0) {
      mealsData = { Dinner: { selected: true, amount: dinnerAmt } }
    }
  }

  const mealTotal = parseFloat(claim.dinner) || Object.values(mealsData).reduce((sum, m) => sum + (m?.selected ? (parseFloat(m.amount) || 0) : 0), 0)

  // Extra Costs
  const extraCosts = Array.isArray(claim.extra_costs)
    ? claim.extra_costs
    : (Array.isArray(claim.extraCosts) ? claim.extraCosts : [])
  const extraTotal = extraCosts.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0)

  const mileageAmt = parseFloat(claim.mileage_amount) || (parseFloat(claim.total_km || 0) * parseFloat(claim.rate_per_km || 0)) || 0

  const totalBill = tripTotal + mealTotal + extraTotal + mileageAmt
  const advanceAmt = parseFloat(claim.advanceBill !== undefined ? claim.advanceBill : claim.advance_bill) || 0
  const due = totalBill - advanceAmt

  const renderSummaryRow = (label, value, currY, variant = 'normal') => {
    const rowH = 7.2
    doc.setDrawColor(...COLORS.border)

    if (variant === 'total') {
      doc.setFillColor(224, 236, 249)
      doc.rect(summaryX, currY, summaryBoxW, rowH, 'F')
      doc.setTextColor(...COLORS.primary)
      doc.setFont('helvetica', 'bold')
    } else if (variant === 'due') {
      doc.setFillColor(...COLORS.primary)
      doc.rect(summaryX, currY, summaryBoxW, rowH, 'F')
      doc.setTextColor(...COLORS.white)
      doc.setFont('helvetica', 'bold')
    } else if (variant === 'advance') {
      doc.setTextColor(220, 38, 38)
      doc.setFont('helvetica', 'normal')
    } else {
      doc.setTextColor(...COLORS.text)
      doc.setFont('helvetica', 'normal')
    }

    doc.rect(summaryX, currY, summaryBoxW, rowH, 'S')
    doc.setFontSize(8.5)

    const maxLabelW = summaryBoxW - 24
    const labelLines = doc.splitTextToSize(label, maxLabelW)
    doc.text(labelLines[0], summaryX + 3, currY + 4.8)
    doc.text(`${value} Tk`, W - ML - 3, currY + 4.8, { align: 'right' })
    return currY + rowH
  }

  let summaryY = y

  // 1. Trip Subtotal
  summaryY = renderSummaryRow('Trip Subtotal', tripTotal.toFixed(0), summaryY)

  // 2. Meals
  let hasMeals = false
  for (const [mealName, data] of Object.entries(mealsData)) {
    if (data && data.selected && parseFloat(data.amount) > 0) {
      let labelText = mealName
      if (data.remark && data.remark.trim()) {
        const rem = data.remark.trim()
        const displayRem = rem.length > 20 ? rem.substring(0, 18) + '..' : rem
        labelText = `${mealName} (${displayRem})`
      }
      summaryY = renderSummaryRow(labelText, parseFloat(data.amount).toFixed(0), summaryY)
      hasMeals = true
    }
  }
  if (!hasMeals && mealTotal > 0) {
    summaryY = renderSummaryRow('Meals', mealTotal.toFixed(0), summaryY)
  }

  // 3. Mileage if any
  if (mileageAmt > 0) {
    summaryY = renderSummaryRow(`Mileage (${claim.total_km} km)`, mileageAmt.toFixed(0), summaryY)
  }

  // 4. Extra Costs
  for (const item of extraCosts) {
    const itemAmt = parseFloat(item.amount) || 0
    if (itemAmt > 0 && item.name) {
      let labelText = item.name.trim()
      if (item.remarks && item.remarks.trim()) {
        const rem = item.remarks.trim()
        const displayRem = rem.length > 20 ? rem.substring(0, 18) + '..' : rem
        labelText = `${item.name.trim()} (${displayRem})`
      }
      summaryY = renderSummaryRow(labelText, itemAmt.toFixed(0), summaryY)
    }
  }

  // 5. Totals
  summaryY = renderSummaryRow('Total Bill', totalBill.toFixed(0), summaryY, 'total')
  summaryY = renderSummaryRow('Advance Bill', advanceAmt > 0 ? `- ${advanceAmt.toFixed(0)}` : '0', summaryY, 'advance')
  summaryY = renderSummaryRow(due < 0 ? 'Excess' : 'Due Payable', due.toFixed(0), summaryY, 'due')

  // In Words & Official note (left side)
  const inWordMaxWidth = summaryX - ML - 8
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9)
  doc.setTextColor(...COLORS.text)
  doc.text('In Word:', ML, y + 5)

  doc.setFont('helvetica', 'italic')
  doc.setTextColor(...COLORS.muted)
  const wordsText = `${toWords(Math.abs(due))} Taka only.`
  const wordLines = doc.splitTextToSize(wordsText, inWordMaxWidth - 16)
  doc.text(wordLines, ML + 16, y + 5)

  // Verification & Payment Stamp
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  if (claim.status === 'paid') {
    doc.setTextColor(16, 185, 129)
    const payInfo = `PAID via ${(claim.payment_method || 'Disbursement').toUpperCase()}${claim.payment_reference ? ` (Ref: ${claim.payment_reference})` : ''}`
    doc.text(`✓ ${payInfo}`, ML, y + 14)
  } else {
    doc.setTextColor(16, 185, 129)
    doc.text('✓ System Verified & Formatted Document', ML, y + 14)
  }

  doc.setTextColor(...COLORS.muted)
  doc.setFontSize(7)
  doc.text(footerNote, ML, y + 18)

  // 5. 4-Column Bangladesh Signature Blocks
  if (summaryY + 30 > 280) {
    doc.addPage()
    y = 40
  } else {
    y = Math.max(summaryY + 22, 256)
  }

  const sigW = TW / 4
  const renderSignature = (label, sublabel, x) => {
    doc.setDrawColor(...COLORS.text)
    doc.setLineWidth(0.2)
    doc.line(x + 3, y, x + sigW - 3, y)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.setTextColor(...COLORS.text)
    doc.text(label, x + sigW / 2, y + 4.5, { align: 'center' })
    if (sublabel) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.5)
      doc.setTextColor(...COLORS.muted)
      const subLines = doc.splitTextToSize(sublabel, sigW - 4)
      doc.text(subLines[0] || '', x + sigW / 2, y + 7.5, { align: 'center' })
    }
  }

  renderSignature(sig1, nameVal, ML)
  renderSignature(sig2, 'Line Manager', ML + sigW)
  renderSignature(sig3, 'Accounts & Finance', ML + sigW * 2)
  renderSignature(sig4, 'Management', ML + sigW * 3)

  const filename = `TA-${(nameVal || 'claim').replace(/\s+/g, '-')}-${claim.claimDate || claim.claim_date || 'draft'}.pdf`
  if (preview) {
    window.open(URL.createObjectURL(doc.output('blob')), '_blank')
  } else {
    doc.save(filename)
  }
}
