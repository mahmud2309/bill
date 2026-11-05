import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { formatBDT } from '../utils/format'
import { motion } from 'framer-motion'
import { NavLink } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { generateClaimPDF } from '../utils/pdfGenerator'
import PDFPreviewModal from './PDFPreviewModal'
import {
  Users, FileText, Search, CreditCard, ThumbsUp, LogOut, CheckCircle, FileDown, Edit2, Clock, Banknote, RefreshCw, AlertCircle, Trash2, Wallet
} from 'lucide-react'
import { BD_PAYMENT_METHODS } from '../utils/roles'
import EditClaimModal from './EditClaimModal'
import HistoryDrawer from './HistoryDrawer'
import { exportCSV, exportXLSX, CLAIM_COLUMNS } from '../utils/exportData'
import { FileSpreadsheet } from 'lucide-react'

const STATUS = {
  pending:  { label: 'Pending',  cls: 'badge-warning' },
  approved: { label: 'Approved', cls: 'badge-success' },
  paid:     { label: 'Paid',     cls: 'badge-info'    },
  rejected: { label: 'Rejected', cls: 'badge-danger'  },
}

const TABS = ['all', 'pending', 'approved', 'paid']

export default function AdminDashboard() {
  const { user, org, isAdmin } = useAuth()
  const [claims, setClaims]     = useState([])
  const [profiles, setProfiles] = useState({})
  const [previewingPDF, setPreviewingPDF] = useState(null)
  const [deletedClaims, setDeletedClaims] = useState([])
  const [loading, setLoading]   = useState(true)
  const [tab, setTab]           = useState('all')
  const [view, setView]           = useState('claims') // 'claims', 'users', or 'deleted'
  const [search, setSearch]     = useState('')
  const [acting, setActing]     = useState(null)
  const [error, setError]       = useState('')
  const [editingClaim, setEditingClaim] = useState(null)
  const [viewingHistory, setViewingHistory] = useState(null)
  const [payingClaim, setPayingClaim] = useState(null)
  const [payForm, setPayForm] = useState({ method: 'bkash', reference: '' })

  const openPaymentModal = (c) => {
    const p = profiles[c.user_id]
    setPayingClaim(c)
    setPayForm({
      method: p?.mfs_provider || 'bkash',
      reference: p?.mfs_number ? `Sent to ${p.mfs_number}` : ''
    })
  }

  const confirmDisbursement = async (e) => {
    e.preventDefault()
    if (!payingClaim) return
    setActing(payingClaim.id + 'paid')
    setError('')

    const { error: err } = await supabase.rpc('mark_claim_paid', {
      p_claim_id: payingClaim.id,
      p_payment_method: payForm.method,
      p_payment_reference: payForm.reference || null,
    })

    if (err) {
      setError(err.message)
    } else {
      setClaims(cs => cs.map(c => c.id === payingClaim.id ? {
        ...c,
        status: 'paid',
        payment_method: payForm.method,
        payment_reference: payForm.reference
      } : c))
      setPayingClaim(null)
    }
    setActing(null)
  }

  const load = async () => {
    setLoading(true)
    setError('')
    const [{ data: claimsData, error: claimsErr }, { data: profilesData, error: profilesErr }] = await Promise.all([
      supabase.from('claims').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*'),
    ])
    if (claimsErr || profilesErr) {
      setError((claimsErr || profilesErr).message || 'Failed to load data.')
    }
    if (claimsData) setClaims(claimsData)
    if (profilesData) {
      const map = {}
      profilesData.forEach(p => { map[p.id] = p })
      setProfiles(map)
    }

    // Safely load deleted claims
    try {
      const { data: deletedData, error: delErr } = await supabase
        .from('deleted_claims')
        .select('*')
        .order('deleted_at', { ascending: false })
      if (!delErr && deletedData) {
        setDeletedClaims(deletedData)
      }
    } catch (e) {
      console.warn('deleted_claims table not available yet:', e)
    }

    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const updateStatus = async (id, status) => {
    setActing(id + status)
    setError('')
    // Approvals go through the approval chain (manager → finance); "paid" is a direct update.
    const { data, error: err } = status === 'approved'
      ? await supabase.rpc('act_on_claim', { p_claim: id, p_action: 'approve', p_comment: null })
      : await supabase.from('claims').update({ status }).eq('id', id)
    if (err) {
      setError(err.message)
    } else {
      const next = status === 'approved' ? (data || 'pending') : status
      setClaims(cs => cs.map(c => c.id === id ? { ...c, status: next } : c))
      if (status === 'approved' && next === 'pending') load()
    }
    setActing(null)
  }

  const handleDeleteClaim = async (c) => {
    if (!window.confirm(`Are you sure you want to delete the claim for "${c.employee_name}"? This action cannot be undone.`)) {
      return
    }

    setActing(c.id + 'delete')
    setError('')

    try {
      const { error: rpcErr } = await supabase.rpc('archive_and_delete_claim', { p_claim_id: c.id })
      if (rpcErr) throw rpcErr

      // 3. Reload data
      await load()
    } catch (err) {
      setError(err.message || 'Failed to delete claim.')
    } finally {
      setActing(null)
    }
  }

  const exportPDF = async (c) => await generateClaimPDF({
    employeeName: c.employee_name,
    employeeId:   c.employee_id,
    designation:  c.designation,
    purpose:      c.purpose,
    claimDate:    c.claim_date,
    itinerary:    c.itinerary    || [],
    dinner:       c.dinner       || 0,
    advanceBill:  c.advance_bill || 0,
    extra_costs:  c.extra_costs  || [],
    mileage_amount: c.mileage_amount || 0,
    status:       c.status,
    payment_method: c.payment_method,
    payment_reference: c.payment_reference,
    notes:        c.notes,
  }, false, org)

  const filtered = claims.filter(c => {
    const okTab    = tab === 'all' || c.status === tab
    const q        = search.toLowerCase()
    const email    = profiles[c.user_id]?.email || ''
    const okSearch = !q ||
      (c.employee_name || '').toLowerCase().includes(q) ||
      (c.purpose || '').toLowerCase().includes(q) ||
      email.toLowerCase().includes(q)
    return okTab && okSearch
  })

  // Stats
  const totalClaims   = claims.length
  const pendingCount  = claims.filter(c => c.status === 'pending').length
  const approvedCount = claims.filter(c => c.status === 'approved').length
  const paidTotal     = claims.filter(c => c.status === 'paid')
                              .reduce((s, c) => s + (parseFloat(c.due_amount) || 0), 0)

  const statCards = [
    { icon: Users,       label: 'Total Claims',   value: totalClaims,             color: '#6366f1', bg: 'rgba(99,102,241,0.1)'  },
    { icon: Clock,       label: 'Pending',         value: pendingCount,             color: '#f59e0b', bg: 'rgba(245,158,11,0.1)'  },
    { icon: CheckCircle, label: 'Approved',         value: approvedCount,            color: '#10b981', bg: 'rgba(16,185,129,0.1)'  },
    { icon: Banknote,    label: 'Total Paid Out',  value: formatBDT(paidTotal, 0), color: '#06b6d4', bg: 'rgba(6,182,212,0.1)'   },
  ]

  return (
    <div className="page">
      <div className="container">

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: 14 }}>
          <div>
            <h1 style={{ fontSize: '1.75rem', fontWeight: 600, letterSpacing: '-0.03em' }}>{t('All claims')}</h1>
            <p className="text-muted text-sm" style={{ marginTop: 4 }}>Every claim in your organization · approve the current step or mark approved claims as paid</p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="glass" style={{ display: 'flex', padding: 3, borderRadius: 8 }}>
              <button className={`btn btn-sm ${view === 'claims' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('claims')}>
                Claims
              </button>
              <button className={`btn btn-sm ${view === 'users' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('users')}>
                Users
              </button>
              <button className={`btn btn-sm ${view === 'deleted' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView('deleted')}>
                Deleted
              </button>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => exportCSV(filtered, CLAIM_COLUMNS, 'billflow-claims')} title={t('Export CSV')}>CSV</button>
            <button className="btn btn-secondary btn-sm" onClick={() => exportXLSX([{ name: 'Claims', rows: filtered, columns: CLAIM_COLUMNS }], 'billflow-claims')} title={t('Export Excel')}><FileSpreadsheet size={13} />Excel</button>
            <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
              <RefreshCw size={13} /> {t('Refresh')}
            </button>
            <NavLink to="/dashboard" className="btn btn-primary btn-sm">
              {t('Dashboard')}
            </NavLink>
          </div>
        </div>

        {/* Stat cards */}
        <div className="rg-4" style={{ marginBottom: 28 }}>
          {statCards.map((card, i) => (
            <motion.div key={card.label} className="glass" style={{ padding: 20 }}
              initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }}>
              <div style={{ width: 38, height: 38, borderRadius: 9, background: card.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                <card.icon size={18} color={card.color} />
              </div>
              <div style={{ fontSize: '1.55rem', fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1 }}>{card.value}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>{card.label}</div>
            </motion.div>
          ))}
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 16 }}>
            <AlertCircle size={15} /> {error}
          </div>
        )}

        {view === 'claims' ? (
          <>
            {/* Filter bar */}
            <div className="glass" style={{ padding: 16, marginBottom: 18, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 160 }}>
                <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                <input className="form-input" style={{ paddingLeft: 35 }} placeholder="Search name, purpose, email…"
                  value={search} onChange={e => setSearch(e.target.value)} />
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {TABS.map(tb => (
                  <button key={tb} className={`btn btn-sm ${tab === tb ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setTab(tb)} style={{ textTransform: 'capitalize' }}>
                    {t(tb[0].toUpperCase() + tb.slice(1))}
                  </button>
                ))}
              </div>
            </div>

            {/* Claims table */}
            <motion.div className="glass" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
              {loading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}>
                  <div className="spinner" style={{ width: 32, height: 32 }} />
                </div>
              ) : filtered.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                  <CheckCircle size={44} color="var(--text-muted)" style={{ margin: '0 auto 14px', display: 'block' }} />
                  <p style={{ fontWeight: 500 }}>{t('No claims found')}</p>
                  <p className="text-muted text-sm" style={{ marginTop: 4 }}>
                    {tab !== 'all' || search ? 'Try changing filters.' : 'No claims have been submitted yet.'}
                  </p>
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>{t('Date')}</th>
                        <th>{t('Employee')}</th>
                        <th>{t('Purpose')}</th>
                        <th>{t('Total Bill')}</th>
                        <th>{t('Advance')}</th>
                        <th>{t('Due')}</th>
                        <th>{t('Status')}</th>
                        <th>{t('Actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((c, i) => {
                        const userEmail = profiles[c.user_id]?.email || '—'
                        const isPending  = c.status === 'pending'
                        const isApproved = c.status === 'approved'

                        return (
                          <motion.tr key={c.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.03 }}>
                            <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                              {c.claim_date ? new Date(c.claim_date + 'T00:00:00').toLocaleDateString('en-GB') : '—'}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}><div style={{ fontWeight: 500 }}>{c.employee_name || '—'}</div><div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{userEmail}</div></td>
                            <td style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                              {c.purpose || '—'}
                              {(c.fraud_flags || []).length > 0 && <div><span className="flag flag-bad" title={c.fraud_flags.map(f => f.message).join('\n')}>{c.fraud_flags.some(f => f.code === 'dup_receipt') ? 'Duplicate receipt' : 'Possible duplicate'}</span></div>}
                            </td>
                            <td style={{ fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                              {formatBDT(parseFloat(c.total_amount || 0), 0)}
                            </td>
                            <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                              {formatBDT(parseFloat(c.advance_bill || 0), 0)}
                            </td>
                            <td style={{ fontWeight: 700, whiteSpace: 'nowrap', color: parseFloat(c.due_amount || 0) < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                              {formatBDT(parseFloat(c.due_amount || 0), 0)}
                            </td>
                            <td>
                              <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                                {t(STATUS[c.status]?.label || c.status)}
                              </span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                {isPending && (
                                  <button
                                    className="btn btn-sm"
                                    style={{ background: 'rgba(16,185,129,0.12)', color: '#047857', border: '1px solid rgba(16,185,129,0.3)', fontWeight: 600, gap: 5 }}
                                    onClick={() => updateStatus(c.id, 'approved')}
                                    disabled={acting === c.id + 'approved'}
                                    title="Approve"
                                  >
                                    {acting === c.id + 'approved'
                                      ? <div className="spinner" style={{ width: 12, height: 12 }} />
                                      : <ThumbsUp size={12} />}
                                    Approve step
                                  </button>
                                )}
                                {isApproved && (
                                  <button
                                    className="btn btn-sm"
                                    style={{ background: 'rgba(2,132,199,0.12)', color: '#0284c7', border: '1px solid rgba(2,132,199,0.3)', fontWeight: 600, gap: 5 }}
                                    onClick={() => openPaymentModal(c)}
                                    disabled={acting === c.id + 'paid'}
                                    title="Mark as Paid & Disburse"
                                  >
                                    {acting === c.id + 'paid'
                                      ? <div className="spinner" style={{ width: 12, height: 12 }} />
                                      : <CreditCard size={12} />}
                                    Mark Paid
                                  </button>
                                )}
                                {isPending && (
                                  <button className="btn btn-secondary btn-sm" onClick={() => setEditingClaim(c)} title="Edit Claim">
                                    <Edit2 size={12} />
                                  </button>
                                )}
                                <button className="btn btn-secondary btn-sm" onClick={() => setViewingHistory(c)} title="View History">
                                  <Clock size={12} />
                                </button>
                                <button className="btn btn-secondary btn-sm" onClick={() => setPreviewingPDF(c)} title="Preview / Download PDF">
                                  <FileDown size={12} />
                                </button>
                                {isAdmin && <button 
                                  className="btn btn-danger btn-sm" 
                                  onClick={() => handleDeleteClaim(c)} 
                                  disabled={acting === c.id + 'delete'} 
                                  title="Delete Claim"
                                >
                                  {acting === c.id + 'delete'
                                    ? <div className="spinner" style={{ width: 12, height: 12 }} />
                                    : <Trash2 size={12} />}
                                </button>}
                              </div>
                            </td>
                          </motion.tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </motion.div>
            {!loading && filtered.length > 0 && (
              <p className="text-muted text-sm" style={{ textAlign: 'center', marginTop: 14 }}>
                {filtered.length} of {claims.length} claim{claims.length !== 1 ? 's' : ''}
              </p>
            )}
          </>
        ) : view === 'users' ? (
          /* Users view */
          <motion.div className="glass" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}>
                <div className="spinner" style={{ width: 32, height: 32 }} />
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>{t('Email')}</th>
                      <th>{t('Role')}</th>
                      <th>Employee Name</th>
                      <th>{t('Staff ID')}</th>
                      <th>{t('Designation')}</th>
                      <th>{t('Department')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.values(profiles).map((p, i) => {
                      // Find most recent claim as fallback if profile details missing
                      const userClaim = claims.find(c => c.user_id === p.id)
                      const empName = p.employee_name || userClaim?.employee_name || '—'
                      const empId   = p.employee_id   || userClaim?.employee_id   || '—'
                      const desig   = p.designation   || userClaim?.designation   || '—'
                      const dept    = p.department    || userClaim?.department    || '—'

                      return (
                        <motion.tr key={p.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.03 }}>
                          <td style={{ fontWeight: 600 }}>{p.email}</td>
                          <td>
                            <span className={`badge ${p.role === 'admin' ? 'badge-primary' : 'badge-default'}`}>
                              {p.role}
                            </span>
                          </td>
                          <td>{empName}</td>
                          <td>{empId}</td>
                          <td>{desig}</td>
                          <td>{dept}</td>
                        </motion.tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        ) : (
          /* Deleted view */
          <motion.div className="glass" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}>
                <div className="spinner" style={{ width: 32, height: 32 }} />
              </div>
            ) : deletedClaims.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                <FileText size={44} color="var(--text-muted)" style={{ margin: '0 auto 14px', display: 'block' }} />
                <p style={{ fontWeight: 500 }}>No deleted claims</p>
                <p className="text-muted text-sm" style={{ marginTop: 4 }}>
                  Claims deleted by admins will appear here.
                </p>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Date Deleted</th>
                      <th>Deleted By</th>
                      <th>{t('Employee')}</th>
                      <th>{t('Purpose')}</th>
                      <th>{t('Total Bill')}</th>
                      <th>{t('Advance')}</th>
                      <th>{t('Due')}</th>
                      <th>Original Status</th>
                      <th>{t('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deletedClaims.map((c, i) => {
                      const deletedByEmail = profiles[c.deleted_by]?.email || '—'
                      return (
                        <motion.tr key={c.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.03 }}>
                          <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            {c.deleted_at ? new Date(c.deleted_at).toLocaleString('en-GB') : '—'}
                          </td>
                          <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {deletedByEmail}
                          </td>
                          <td style={{ fontWeight: 500 }}>{c.employee_name || '—'}</td>
                          <td style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                            {c.purpose || '—'}
                          </td>
                          <td style={{ fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                            {formatBDT(parseFloat(c.total_amount || 0), 0)}
                          </td>
                          <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            {formatBDT(parseFloat(c.advance_bill || 0), 0)}
                          </td>
                          <td style={{ fontWeight: 700, whiteSpace: 'nowrap', color: parseFloat(c.due_amount || 0) < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                            {formatBDT(parseFloat(c.due_amount || 0), 0)}
                          </td>
                          <td>
                            <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                              {t(STATUS[c.status]?.label || c.status)}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              <button className="btn btn-secondary btn-sm" onClick={() => setViewingHistory(c)} title="View History">
                                <Clock size={12} />
                              </button>
                              <button className="btn btn-secondary btn-sm" onClick={() => setPreviewingPDF(c)} title="Preview / Download PDF">
                                <FileDown size={12} />
                              </button>
                            </div>
                          </td>
                        </motion.tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        )}

      </div>
      {editingClaim && <EditClaimModal claim={editingClaim} onClose={() => setEditingClaim(null)} onSuccess={() => { setEditingClaim(null); load(); }} />}
      {viewingHistory && <HistoryDrawer claim={viewingHistory} onClose={() => setViewingHistory(null)} />}
      {previewingPDF && <PDFPreviewModal claim={previewingPDF} onClose={() => setPreviewingPDF(null)} />}

      {/* Payment Disbursement Modal */}
      {payingClaim && (
        <div className="pdf-modal-backdrop" onClick={() => setPayingClaim(null)}>
          <div
            className="card"
            style={{ width: '100%', maxWidth: 440, margin: 'auto', padding: 24 }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 700 }}>Disburse Payment</h2>
                <p className="text-muted text-sm">
                  {payingClaim.employee_name || 'Staff'} · Due: {formatBDT(payingClaim.due_amount)}
                </p>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setPayingClaim(null)}>✕</button>
            </div>

            {profiles[payingClaim.user_id]?.mfs_number && (
              <div style={{ background: 'var(--surface-sunken)', padding: '10px 12px', borderRadius: 6, marginBottom: 14, fontSize: 12.5 }}>
                <span className="text-muted">Employee Account: </span>
                <strong>{BD_PAYMENT_METHODS[profiles[payingClaim.user_id]?.mfs_provider] || profiles[payingClaim.user_id]?.mfs_provider}: </strong>
                <span>{profiles[payingClaim.user_id]?.mfs_number}</span>
              </div>
            )}

            <form onSubmit={confirmDisbursement} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-group">
                <label className="form-label">Payment Channel *</label>
                <select
                  className="form-select"
                  value={payForm.method}
                  onChange={e => setPayForm({ ...payForm, method: e.target.value })}
                >
                  {Object.entries(BD_PAYMENT_METHODS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Payment Reference / TrxID</label>
                <input
                  className="form-input"
                  placeholder="e.g. bKash TrxID: 9X87KL2M or Chq #1049"
                  value={payForm.reference}
                  onChange={e => setPayForm({ ...payForm, reference: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setPayingClaim(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={acting === payingClaim.id + 'paid'}>
                  {acting === payingClaim.id + 'paid' ? <div className="spinner" /> : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
