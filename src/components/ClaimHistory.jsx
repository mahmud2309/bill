import { useState, useEffect, useMemo } from 'react'
import { t } from '../i18n'
import { formatBDT } from '../utils/format'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { generateClaimPDF } from '../utils/pdfGenerator'
import PDFPreviewModal from './PDFPreviewModal'
import {
  FileText, Search, FileDown, RefreshCw, Edit2, Clock,
  Plus, CheckCircle2, AlertCircle, TrendingUp, Calendar, X, ArrowUpDown
} from 'lucide-react'
import EditClaimModal from './EditClaimModal'
import HistoryDrawer from './HistoryDrawer'
import PolicyFlags from './PolicyFlags'
import { exportCSV, exportXLSX, CLAIM_COLUMNS } from '../utils/exportData'
import { FileSpreadsheet } from 'lucide-react'
import { ChainDots } from './ApprovalChain'

const STATUS = {
  pending:  { label: 'Pending',  cls: 'badge-warning' },
  approved: { label: 'Approved', cls: 'badge-success' },
  paid:     { label: 'Paid',     cls: 'badge-info' },
  rejected: { label: 'Rejected', cls: 'badge-danger' },
}

const TABS = ['all', 'pending', 'approved', 'rejected']

function fmtDate(s) {
  if (!s) return '—'
  const parts = String(s).split('T')[0].split('-')
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`
  }
  return s
}

export default function ClaimHistory() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('all')
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('newest') // 'newest' | 'oldest' | 'amount'
  const [editingClaim, setEditingClaim] = useState(null)
  const [viewingHistory, setViewingHistory] = useState(null)
  const [previewingPDF, setPreviewingPDF] = useState(null)
  const [chains, setChains] = useState({})
  const flagsOf = (c) => [...(c.fraud_flags || []), ...(c.policy_flags || [])]

  const fetchClaims = async () => {
    setLoading(true)
    const { data } = await supabase
      .from('claims')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
    if (data) setClaims(data)
    const ids = (data || []).map(c => c.id)
    if (ids.length) {
      const { data: steps } = await supabase.from('claim_approvals').select('*').in('claim_id', ids).order('step_no')
      const by = {}; (steps || []).forEach(s => { (by[s.claim_id] ||= []).push(s) }); setChains(by)
    }
    setLoading(false)
  }

  useEffect(() => { fetchClaims() }, [])

  // KPI Metrics Calculation
  const stats = useMemo(() => {
    const totalCount = claims.length
    const pendingCount = claims.filter(c => c.status === 'pending').length
    const approvedCount = claims.filter(c => c.status === 'approved').length
    const rejectedCount = claims.filter(c => c.status === 'rejected').length
    const totalAmount = claims.reduce((s, c) => s + (parseFloat(c.total_amount) || 0), 0)
    const pendingDue = claims
      .filter(c => c.status === 'pending')
      .reduce((s, c) => s + (parseFloat(c.due_amount) || 0), 0)

    return { totalCount, pendingCount, approvedCount, rejectedCount, totalAmount, pendingDue }
  }, [claims])

  // Filtered & Sorted Claims
  const filtered = useMemo(() => {
    let result = claims.filter(c => {
      const okTab    = tab === 'all' || c.status === tab
      const q        = search.trim().toLowerCase()
      const okSearch = !q ||
        (c.employee_name || '').toLowerCase().includes(q) ||
        (c.purpose || '').toLowerCase().includes(q) ||
        (c.department || '').toLowerCase().includes(q) ||
        (c.claim_date || '').toLowerCase().includes(q)
      return okTab && okSearch
    })

    if (sortBy === 'oldest') {
      result.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    } else if (sortBy === 'amount') {
      result.sort((a, b) => (parseFloat(b.total_amount) || 0) - (parseFloat(a.total_amount) || 0))
    } else {
      // Default: newest
      result.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    }

    return result
  }, [claims, tab, search, sortBy])

  return (
    <div className="page">
      <div className="container">

        {/* ── 1. Page Header Bar ── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: '1.65rem', fontWeight: 600, letterSpacing: '-0.03em', margin: 0 }}>
              {t('Claim History')}
            </h1>
            <p className="text-muted text-sm" style={{ marginTop: 3 }}>
              Review, track reimbursement status, and preview official PDFs
            </p>
          </div>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => exportCSV(filtered, CLAIM_COLUMNS, 'billflow-claims')} title={t('Export CSV')}>CSV</button>
            <button className="btn btn-secondary btn-sm" onClick={() => exportXLSX([{ name: 'Claims', rows: filtered, columns: CLAIM_COLUMNS }], 'billflow-claims')} title={t('Export Excel')}><FileSpreadsheet size={13} />Excel</button>
            <button className="btn btn-secondary btn-sm" onClick={fetchClaims} disabled={loading} style={{ gap: 5 }}>
              <RefreshCw size={13} className={loading ? 'spinner' : ''} /> {t('Refresh')}
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => navigate('/create')} style={{ gap: 5, fontWeight: 700 }}>
              <Plus size={14} /> {t('New Claim')}
            </button>
          </div>
        </div>

        {/* ── 2. Executive KPI Stat Cards ── */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 12,
          marginBottom: 20
        }}>
          {/* Card 1: Total Claims */}
          <div className="glass" style={{ padding: '14px 16px', borderRadius: 'var(--radius)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}>
                Total Claims
              </span>
              <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(99,102,241,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FileText size={14} color="var(--primary)" />
              </div>
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              {stats.totalCount}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              All submitted reimbursement files
            </div>
          </div>

          {/* Card 2: Pending Approval */}
          <div className="glass" style={{ padding: '14px 16px', borderRadius: 'var(--radius)', borderLeft: '3px solid var(--warning)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: '0.74rem', color: 'var(--warning)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}>
                Pending Review
              </span>
              <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(245,158,11,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Clock size={14} color="var(--warning)" />
              </div>
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 600, color: 'var(--warning)' }}>
              {stats.pendingCount}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              {formatBDT(stats.pendingDue, 0)} awaiting processing
            </div>
          </div>

          {/* Card 3: Approved Claims */}
          <div className="glass" style={{ padding: '14px 16px', borderRadius: 'var(--radius)', borderLeft: '3px solid var(--success)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: '0.74rem', color: 'var(--success)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}>
                {t('Approved')}
              </span>
              <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(16,185,129,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckCircle2 size={14} color="var(--success)" />
              </div>
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 600, color: 'var(--success)' }}>
              {stats.approvedCount}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              Cleared by Accounts & Management
            </div>
          </div>

          {/* Card 4: Total Reimbursement Claimed */}
          <div className="glass" style={{ padding: '14px 16px', borderRadius: 'var(--radius)', borderLeft: '3px solid var(--accent)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: '0.74rem', color: 'var(--text-primary)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}>
                Total Claimed
              </span>
              <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(6,182,212,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <TrendingUp size={14} color="var(--accent)" />
              </div>
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              {formatBDT(stats.totalAmount, 0)}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              Cumulative gross expenses recorded
            </div>
          </div>
        </div>

        {/* ── 3. Search & Interactive Filter Controls ── */}
        <div className="glass" style={{ padding: '12px 16px', marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          
          {/* Status Tabs with Live Count Pills */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {TABS.map(tb => {
              const count = tb === 'all'
                ? stats.totalCount
                : (tb === 'pending' ? stats.pendingCount : (tb === 'approved' ? stats.approvedCount : stats.rejectedCount))
              return (
                <button
                  key={tb}
                  className={`btn btn-sm ${tab === tb ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setTab(tb)}
                  style={{ textTransform: 'capitalize', fontSize: '0.76rem', gap: 6, padding: '5px 10px' }}
                >
                  <span>{t(tb[0].toUpperCase() + tb.slice(1))}</span>
                  <span style={{
                    fontSize: '0.68rem',
                    padding: '1px 5px',
                    borderRadius: 10,
                    background: tab === tb ? 'rgba(255,255,255,0.22)' : 'var(--border)',
                    fontWeight: 700
                  }}>
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Search Box & Sort Dropdown */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 280px', maxWidth: 440, minWidth: 200, marginLeft: 'auto' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
              <input
                className="form-input"
                style={{ paddingLeft: 32, paddingRight: search ? 28 : 10, height: 34, fontSize: '0.8rem' }}
                placeholder="Search employee, purpose, date…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 2 }}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              <ArrowUpDown size={13} color="var(--text-muted)" />
              <select
                className="form-input"
                value={sortBy}
                onChange={e => setSortBy(e.target.value)}
                style={{ height: 34, fontSize: '0.75rem', padding: '0 8px', width: 'auto' }}
              >
                <option value="newest">{t('Newest')}</option>
                <option value="oldest">{t('Oldest')}</option>
                <option value="amount">Highest Amount</option>
              </select>
            </div>
          </div>
        </div>

        {/* ── 4. Main Table & Mobile Card View ── */}
        <motion.div className="glass" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '60px 20px', gap: 12 }}>
              <div className="spinner" style={{ width: 32, height: 32 }} />
              <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Loading claim records...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '60px 20px' }}>
              <FileText size={44} color="var(--text-muted)" style={{ margin: '0 auto 12px', display: 'block', opacity: 0.6 }} />
              <p style={{ fontWeight: 600, fontSize: '0.95rem', marginBottom: 4 }}>{t('No claims found')}</p>
              <p className="text-muted text-sm" style={{ maxWidth: 360, margin: '0 auto 16px' }}>
                {search || tab !== 'all' ? 'Try clearing your search or selecting a different tab filter.' : 'You have not submitted any travel allowance claims yet.'}
              </p>
              {(search || tab !== 'all') ? (
                <button className="btn btn-secondary btn-sm" onClick={() => { setSearch(''); setTab('all'); }}>
                  Reset Filters
                </button>
              ) : (
                <button className="btn btn-primary btn-sm" onClick={() => navigate('/create')}>
                  <Plus size={13} /> Create First Claim
                </button>
              )}
            </div>
          ) : (
            <>
              {/* ── DESKTOP TABLE VIEW ── */}
              <div className="claim-desktop-only" style={{ overflowX: 'auto', width: '100%' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', width: 95 }}>{t('Date')}</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Approval &amp; flags</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Purpose')}</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'right', width: 110 }}>{t('Total Bill')}</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'right', width: 100 }}>{t('Advance')}</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'right', width: 110 }}>{t('Net Due')}</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'center', width: 100 }}>{t('Status')}</th>
                      <th style={{ padding: '11px 14px', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'center', width: 140 }}>{t('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((c, i) => (
                      <motion.tr
                        key={c.id}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: i * 0.02 }}
                        style={{ borderBottom: '1px solid var(--bg-subtle)', transition: 'background 0.15s ease' }}
                        onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-subtle)'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        {/* Date */}
                        <td style={{ padding: '11px 14px', color: 'var(--text-secondary)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                          {fmtDate(c.claim_date)}
                        </td>

                        {/* Approval steps + policy / duplicate flags */}
                        <td style={{ padding: '11px 14px', maxWidth: 240 }}>
                          <ChainDots steps={chains[c.id] || []} />
                          <div style={{ marginTop: 4 }} title={flagsOf(c).map(f => f.message).join('\n')}>
                            <PolicyFlags flags={flagsOf(c).slice(0, 1)} compact emptyText="No flags" />
                            {flagsOf(c).length > 1 && <span className="text-muted" style={{ fontSize: 11 }}> +{flagsOf(c).length - 1}</span>}
                          </div>
                        </td>

                        {/* Purpose */}
                        <td style={{ padding: '11px 14px', maxWidth: 220 }}>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.purpose}>
                            {c.purpose || 'Official Visit'}
                          </div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                            {Array.isArray(c.itinerary) ? `${c.itinerary.length} trip leg${c.itinerary.length !== 1 ? 's' : ''}` : '1 leg'}
                            {Array.isArray(c.extra_costs) && c.extra_costs.length > 0 ? ` • ${c.extra_costs.length} extra cost${c.extra_costs.length !== 1 ? 's' : ''}` : ''}
                          </div>
                        </td>

                        {/* Total Bill */}
                        <td style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
                          {formatBDT(parseFloat(c.total_amount || 0), 0)}
                        </td>

                        {/* Advance */}
                        <td style={{ padding: '11px 14px', textAlign: 'right', color: 'var(--text-secondary)', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                          {parseFloat(c.advance_bill || 0) > 0 ? formatBDT(parseFloat(c.advance_bill), 0) : '—'}
                        </td>

                        {/* Net Due */}
                        <td style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap', fontSize: '0.86rem', color: parseFloat(c.due_amount || 0) < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                          {formatBDT(parseFloat(c.due_amount || 0), 0)}
                        </td>

                        {/* Status */}
                        <td style={{ padding: '11px 14px', textAlign: 'center' }}>
                          <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                            {t(STATUS[c.status]?.label || c.status)}
                          </span>
                        </td>

                        {/* Actions */}
                        <td style={{ padding: '11px 14px', textAlign: 'center' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => setPreviewingPDF(c)}
                              title="Preview Official PDF Document"
                              style={{ gap: 4, padding: '4px 8px', fontSize: '0.74rem' }}
                            >
                              <FileDown size={13} color="#38bdf8" />
                              <span style={{ fontWeight: 600 }}>PDF</span>
                            </button>

                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => setViewingHistory(c)}
                              title="Audit History Timeline"
                              style={{ padding: '4px 6px', color: 'var(--text-muted)' }}
                            >
                              <Clock size={13} />
                            </button>

                            {c.status === 'pending' && (
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() => setEditingClaim(c)}
                                title="Edit Claim"
                                style={{ padding: '4px 6px', color: 'var(--text-muted)' }}
                              >
                                <Edit2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </motion.tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* ── MOBILE CARDS VIEW ── */}
              <div className="claim-mobile-only" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 10 }}>
                {filtered.map((c, i) => (
                  <motion.div
                    key={c.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.02 }}
                    className="glass"
                    style={{
                      padding: 12,
                      borderRadius: 'var(--radius)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      border: '1px solid var(--border)'
                    }}
                  >
                    {/* Header: Name, Date & Status */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-primary)' }}>
                          {c.employee_name || 'Staff'}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                          {fmtDate(c.claim_date)} • {c.employee_id || 'ID'} {c.department ? `(${c.department})` : ''}
                        </div>
                      </div>
                      <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                        {t(STATUS[c.status]?.label || c.status)}
                      </span>
                    </div>

                    {/* Purpose */}
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      <strong>Purpose:</strong> {c.purpose || 'Official Visit'}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <ChainDots steps={chains[c.id] || []} />
                      <PolicyFlags flags={flagsOf(c)} compact emptyText="No flags" />
                    </div>

                    {/* Financial Pills */}
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, 1fr)',
                      gap: 6,
                      background: 'var(--bg-subtle)',
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border)'
                    }}>
                      <div>
                        <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Total')}</div>
                        <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {formatBDT(parseFloat(c.total_amount || 0), 0)}
                        </div>
                      </div>

                      <div>
                        <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Advance')}</div>
                        <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--danger)' }}>
                          {formatBDT(parseFloat(c.advance_bill || 0), 0)}
                        </div>
                      </div>

                      <div>
                        <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('Due')}</div>
                        <div style={{ fontSize: '0.88rem', fontWeight: 600, color: parseFloat(c.due_amount || 0) < 0 ? 'var(--danger)' : 'var(--primary)' }}>
                          {formatBDT(parseFloat(c.due_amount || 0), 0)}
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingTop: 4 }}>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => setPreviewingPDF(c)}
                        style={{ flex: 1, height: 32, justifyContent: 'center', gap: 5, fontSize: '0.76rem' }}
                      >
                        <FileDown size={14} color="#38bdf8" /> Preview PDF
                      </button>

                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => setViewingHistory(c)}
                        title="Timeline"
                        style={{ height: 32, padding: '0 8px' }}
                      >
                        <Clock size={14} />
                      </button>

                      {c.status === 'pending' && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => setEditingClaim(c)}
                          title="Edit"
                          style={{ height: 32, padding: '0 8px' }}
                        >
                          <Edit2 size={14} />
                        </button>
                      )}
                    </div>
                  </motion.div>
                ))}
              </div>
            </>
          )}
        </motion.div>

        {/* Footer Record Counter */}
        {!loading && filtered.length > 0 && (
          <p className="text-muted text-sm" style={{ textAlign: 'center', marginTop: 14 }}>
            Showing {filtered.length} of {claims.length} claim record{claims.length !== 1 ? 's' : ''}
          </p>
        )}

      </div>

      {/* Modals */}
      {editingClaim && (
        <EditClaimModal
          claim={editingClaim}
          onClose={() => setEditingClaim(null)}
          onSuccess={() => { setEditingClaim(null); fetchClaims(); }}
        />
      )}
      {viewingHistory && (
        <HistoryDrawer
          claim={viewingHistory}
          onClose={() => setViewingHistory(null)}
        />
      )}
      {previewingPDF && (
        <PDFPreviewModal
          claim={previewingPDF}
          onClose={() => setPreviewingPDF(null)}
        />
      )}
    </div>
  )
}
