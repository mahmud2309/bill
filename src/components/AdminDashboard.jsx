import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import { NavLink } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { generateClaimPDF } from '../utils/pdfGenerator'
import PDFPreviewModal from './PDFPreviewModal'
import {
  Users, FileText, Search, CreditCard, ThumbsUp, LogOut, CheckCircle, FileDown, Edit2, Clock, Banknote, RefreshCw, AlertCircle, Trash2
} from 'lucide-react'
import EditClaimModal from './EditClaimModal'
import HistoryDrawer from './HistoryDrawer'

const STATUS = {
  pending:  { label: 'Pending',  cls: 'badge-warning' },
  approved: { label: 'Approved', cls: 'badge-success' },
  paid:     { label: 'Paid',     cls: 'badge-info'    },
  rejected: { label: 'Rejected', cls: 'badge-danger'  },
}

const TABS = ['all', 'pending', 'approved', 'paid']

export default function AdminDashboard() {
  const { user } = useAuth()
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

  const load = async () => {
    setLoading(true)
    setError('')
    const [{ data: claimsData }, { data: profilesData }] = await Promise.all([
      supabase.from('claims').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*'),
    ])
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
    const { error: err } = await supabase
      .from('claims')
      .update({ status })
      .eq('id', id)
    if (err) {
      setError(err.message)
    } else {
      setClaims(cs => cs.map(c => c.id === id ? { ...c, status } : c))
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
      // 1. Insert into deleted_claims table
      const { error: insErr } = await supabase.from('deleted_claims').insert({
        original_id: c.id,
        user_id: c.user_id,
        employee_name: c.employee_name,
        employee_id: c.employee_id,
        department: c.department,
        designation: c.designation,
        claim_date: c.claim_date,
        purpose: c.purpose,
        itinerary: c.itinerary,
        total_km: c.total_km,
        rate_per_km: c.rate_per_km,
        dinner: c.dinner,
        advance_bill: c.advance_bill,
        due_amount: c.due_amount,
        total_amount: c.total_amount,
        status: c.status,
        extra_costs: c.extra_costs || [],
        notes: c.notes,
        deleted_by: user?.id
      })

      if (insErr) throw insErr

      // 2. Delete from claims table
      const { error: delErr } = await supabase.from('claims').delete().eq('id', c.id)
      if (delErr) throw delErr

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
    notes:        c.notes,
  })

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
    { icon: Banknote,    label: 'Total Paid Out',  value: `Tk ${paidTotal.toFixed(0)}`, color: '#06b6d4', bg: 'rgba(6,182,212,0.1)'   },
  ]

  return (
    <div className="page">
      <div className="container">

        {/* Header */}
        <div className="flex items-center justify-between" style={{ marginBottom: 32 }}>
          <div>
            <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>Admin Panel</h1>
            <p className="text-muted text-sm" style={{ marginTop: 4 }}>Review, approve, and pay all user claims</p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <div className="glass" style={{ display: 'flex', padding: 4, borderRadius: 8, marginRight: 8 }}>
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
            <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
              <RefreshCw size={13} /> Refresh
            </button>
            <NavLink to="/dashboard" className="btn btn-primary btn-sm">
              Dashboard
            </NavLink>
          </div>
        </div>

        {/* Stat cards */}
        <div className="grid-4" style={{ marginBottom: 28 }}>
          {statCards.map((card, i) => (
            <motion.div key={card.label} className="glass" style={{ padding: 20 }}
              initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }}>
              <div style={{ width: 38, height: 38, borderRadius: 9, background: card.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                <card.icon size={18} color={card.color} />
              </div>
              <div style={{ fontSize: '1.55rem', fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1 }}>{card.value}</div>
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
                {TABS.map(t => (
                  <button key={t} className={`btn btn-sm ${tab === t ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setTab(t)} style={{ textTransform: 'capitalize' }}>
                    {t}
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
                  <p style={{ fontWeight: 500 }}>No claims found</p>
                  <p className="text-muted text-sm" style={{ marginTop: 4 }}>
                    {tab !== 'all' || search ? 'Try changing filters.' : 'No claims have been submitted yet.'}
                  </p>
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>User</th>
                        <th>Employee</th>
                        <th>Purpose</th>
                        <th>Total Bill</th>
                        <th>Advance</th>
                        <th>Due</th>
                        <th>Status</th>
                        <th>Actions</th>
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
                            <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {userEmail}
                            </td>
                            <td style={{ fontWeight: 500 }}>{c.employee_name || '—'}</td>
                            <td style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                              {c.purpose || '—'}
                            </td>
                            <td style={{ fontWeight: 600, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
                              Tk {parseFloat(c.total_amount || 0).toFixed(0)}
                            </td>
                            <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                              Tk {parseFloat(c.advance_bill || 0).toFixed(0)}
                            </td>
                            <td style={{ fontWeight: 700, whiteSpace: 'nowrap', color: parseFloat(c.due_amount || 0) < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                              Tk {parseFloat(c.due_amount || 0).toFixed(0)}
                            </td>
                            <td>
                              <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                                {STATUS[c.status]?.label || c.status}
                              </span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                {isPending && (
                                  <button
                                    className="btn btn-sm"
                                    style={{ background: 'rgba(16,185,129,0.12)', color: '#34d399', border: '1px solid rgba(16,185,129,0.25)', gap: 5 }}
                                    onClick={() => updateStatus(c.id, 'approved')}
                                    disabled={acting === c.id + 'approved'}
                                    title="Approve"
                                  >
                                    {acting === c.id + 'approved'
                                      ? <div className="spinner" style={{ width: 12, height: 12 }} />
                                      : <ThumbsUp size={12} />}
                                    Approve
                                  </button>
                                )}
                                {isApproved && (
                                  <button
                                    className="btn btn-sm"
                                    style={{ background: 'rgba(6,182,212,0.12)', color: '#22d3ee', border: '1px solid rgba(6,182,212,0.25)', gap: 5 }}
                                    onClick={() => updateStatus(c.id, 'paid')}
                                    disabled={acting === c.id + 'paid'}
                                    title="Mark as Paid"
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
                                <button 
                                  className="btn btn-danger btn-sm" 
                                  onClick={() => handleDeleteClaim(c)} 
                                  disabled={acting === c.id + 'delete'} 
                                  title="Delete Claim"
                                >
                                  {acting === c.id + 'delete'
                                    ? <div className="spinner" style={{ width: 12, height: 12 }} />
                                    : <Trash2 size={12} />}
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
                      <th>Email</th>
                      <th>Role</th>
                      <th>Employee Name</th>
                      <th>Staff ID</th>
                      <th>Designation</th>
                      <th>Department</th>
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
                      <th>Employee</th>
                      <th>Purpose</th>
                      <th>Total Bill</th>
                      <th>Advance</th>
                      <th>Due</th>
                      <th>Original Status</th>
                      <th>Actions</th>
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
                          <td style={{ fontWeight: 600, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
                            Tk {parseFloat(c.total_amount || 0).toFixed(0)}
                          </td>
                          <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            Tk {parseFloat(c.advance_bill || 0).toFixed(0)}
                          </td>
                          <td style={{ fontWeight: 700, whiteSpace: 'nowrap', color: parseFloat(c.due_amount || 0) < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                            Tk {parseFloat(c.due_amount || 0).toFixed(0)}
                          </td>
                          <td>
                            <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                              {STATUS[c.status]?.label || c.status}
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
    </div>
  )
}
