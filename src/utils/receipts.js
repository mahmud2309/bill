import { supabase } from '../lib/supabase'

export const RECEIPT_BUCKET = 'receipts'
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024
export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']

export async function sha256Hex(file) {
  const buf = await file.arrayBuffer()
  const hash = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
}

// Upload to <org>/<user>/<uuid>.<ext> (storage policies enforce this layout)
// and record metadata in claim_receipts. Returns the claim_receipts row.
export async function uploadReceipt(file, { orgId, userId }) {
  if (!RECEIPT_TYPES.includes(file.type)) throw new Error('Only JPG, PNG, WEBP, HEIC or PDF receipts are allowed')
  if (file.size > MAX_RECEIPT_BYTES) throw new Error('Receipt is larger than 10 MB')
  const sha256 = await sha256Hex(file)
  const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)
  const path = `${orgId}/${userId}/${crypto.randomUUID()}.${ext}`
  const { error: upErr } = await supabase.storage.from(RECEIPT_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (upErr) throw upErr
  const { data: dupes } = await supabase.from('claim_receipts').select('id').eq('sha256', sha256).limit(1)
  const { data, error } = await supabase.from('claim_receipts').insert({
    org_id: orgId, user_id: userId, storage_path: path, file_name: file.name,
    mime_type: file.type, size_bytes: file.size, sha256,
  }).select('*').single()
  if (error) { await supabase.storage.from(RECEIPT_BUCKET).remove([path]); throw error }
  return { ...data, seenBefore: (dupes || []).length > 0 }
}

export async function removeReceipt(row) {
  await supabase.from('claim_receipts').delete().eq('id', row.id)
  await supabase.storage.from(RECEIPT_BUCKET).remove([row.storage_path])
}

export async function receiptUrl(path) {
  const { data, error } = await supabase.storage.from(RECEIPT_BUCKET).createSignedUrl(path, 300)
  if (error) throw error
  return data.signedUrl
}

// ── OCR (runs fully in the browser; tesseract.js is loaded on first use) ──
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const iso = (y, m, d) => {
  y = +y; m = +m; d = +d; if (y < 100) y += 2000
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 2000 && y < 2100)) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function parseReceiptText(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  // amount: prefer a line mentioning total, else the largest money-looking number
  const money = (l) => [...l.replace(/,/g, '').matchAll(/(?:৳|tk\.?|bdt|rs\.?)?\s*(\d{1,7}(?:\.\d{1,2})?)/gi)].map(m => parseFloat(m[1])).filter(n => n > 0)
  let amount = null
  const totalLine = [...lines].reverse().find(l => /(grand\s*total|net\s*total|total|amount\s*due|payable)/i.test(l) && money(l).length)
  if (totalLine) amount = Math.max(...money(totalLine))
  else {
    const all = lines.filter(l => /[৳.]|tk|bdt/i.test(l)).flatMap(money).filter(n => n < 1e6)
    if (all.length) amount = Math.max(...all)
  }
  // date: dd/mm/yyyy, yyyy-mm-dd, or 12 Oct 2026
  let date = null
  for (const l of lines) {
    let m
    if ((m = l.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) date = iso(m[1], m[2], m[3])
    else if ((m = l.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) date = iso(m[3], m[2], m[1])
    else if ((m = l.match(/(\d{1,2})\s*([A-Za-z]{3})[a-z]*[\s,.-]*(\d{2,4})/)) && MONTHS[m[2].toLowerCase()]) date = iso(m[3], MONTHS[m[2].toLowerCase()], m[1])
    if (date) break
  }
  // vendor: first line with mostly letters that is not a generic header
  const vendor = lines.find(l => /[A-Za-z\u0980-\u09FF]{3}/.test(l) && !/(invoice|receipt|\bbill\b|\btax\b|\bvat\b|date|cash memo|\btel\b|phone|mobile|www|@)/i.test(l) && l.replace(/[^A-Za-z\u0980-\u09FF]/g, '').length >= l.length * 0.5)
  return { amount, date, vendor: vendor ? vendor.slice(0, 80) : null }
}

export async function ocrReceipt(file, onProgress) {
  if (!file.type.startsWith('image/') || file.type === 'image/heic') return null   // PDFs/HEIC: no in-browser OCR
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng', 1, { logger: m => m.status === 'recognizing text' && onProgress?.(m.progress) })
  try {
    const { data } = await worker.recognize(file)
    return { ...parseReceiptText(data.text || ''), text: (data.text || '').slice(0, 4000) }
  } finally {
    await worker.terminate()
  }
}
