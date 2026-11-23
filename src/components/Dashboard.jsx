import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import {
  FileText, Plus, ArrowRight, Users, CheckSquare,
  FileStack, Settings as SettingsIcon, BarChart3,
  Clock, CheckCircle, Banknote, ShieldCheck
} from 'lucide-react'
import { formatBDT, formatDate } from '../utils/format'
import ApprovalChain from './ApprovalChain'
import PolicyFlags from './PolicyFlags'

const STATUS = {
  pending:  { label: 'Pending',  cls: 'badge-warning' },
  approved: { label: 'Approved', cls: 'badge-success' },
  paid:     { label: 'Paid',     cls: 'badge-info' },
  rejected: { label: 'Rejected', cls: 'badge-danger' },
}

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export default function Dashboard() {
  const { user, profile, org, isAdmin, canCreateBill } = useAuth()
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState('')
  const [chain, setChain] = useState([])
  const navigate = useNavigate()
  const [claims, setClaims] = useState([])
  const [companyMembersCount, setCompanyMembersCount] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user) return

    // If Admin (or user who cannot create bills): Load company-wide claims and metrics
    if (isAdmin || !canCreateBill) {
      Promise.all([
        supabase.from('claims').select('*').order('created_at', { ascending: false }).limit(20),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('org_id', org?.id || profile?.org_id).or('is_super_admin.is.null,is_super_admin.eq.false')
      ]).then(([{ data: cData, error: cErr }, { count, error: mErr }]) => {
        if (cErr) setError(cErr.message)
        if (cData) setClaims(cData)
        if (count !== null) setCompanyMembersCount(count)
        setLoading(false)
      })
      return
    }

    // For Employees: Load user's own claims and latest pending approval chain
    supabase
      .from('claims')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .then(({ data, error: err }) => {
        if (err) setError(err.message || 'Failed to load claims.')
        if (data) setClaims(data)
        setLoading(false)
        const latest = (data || []).find(c => c.status === 'pending')
        if (latest) {
          supabase.from('claim_approvals').select('*').eq('claim_id', latest.id).order('step_no')
            .then(async ({ data: steps }) => {
              const ids = [...new Set((steps || []).map(x => x.acted_by || x.approver_id).filter(Boolean))]
              const { data: ppl } = ids.length ? await supabase.from('profiles').select('id, employee_name, email').in('id', ids) : { data: [] }
              const nm = Object.fromEntries((ppl || []).map(p => [p.id, p.employee_name || p.email]))
              setChain((steps || []).map(x => ({ ...x, approver_name: nm[x.acted_by || x.approver_id] })))
            })
        }
      })
  }, [user?.id, isAdmin, canCreateBill, org?.id])

  const sum = (list) => list.reduce((s, c) => s + (parseFloat(c.total_amount) || 0), 0)
  const byStatus = (st) => claims.filter(c => c.status === st)
  const now = new Date()
  const thisMonth = (c) => {
    const d = new Date(c.claim_date || c.created_at)
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
  }

  const pending = byStatus('pending')
  const approved = byStatus('approved')
  const paidThisMonth = byStatus('paid').filter(thisMonth)
  const latestPending = claims.find(c => c.status === 'pending')
  const name = profile?.employee_name || user?.email?.split('@')[0] || 'User'

  // ─────────────────────────────────────────────────────────────────────────────
  // COMPANY ADMIN DASHBOARD (Strict: Admin does not create bills)
  // ─────────────────────────────────────────────────────────────────────────────
  if (isAdmin || !canCreateBill) {
    const adminCards = [
      { label: 'Pending Approvals', value: pending.length, foot: `Value: ${formatBDT(sum(pending), 0)}`, dot: '#F59E0B' },
      { label: 'Approved (Ready to Pay)', value: approved.length, foot: `Due: ${formatBDT(approved.reduce((s, c) => s + (parseFloat(c.due_amount) || 0), 0), 0)}`, dot: '#10B981' },
      { label: 'Disbursed This Month', value: formatBDT(sum(paidThisMonth), 0), foot: `${paidThisMonth.length} bills paid`, dot: '#0EA5E9' },
      { label: 'Active Team Members', value: companyMembersCount, foot: `${org?.name || 'Workspace'} team`, dot: '#4F46E5' },
    ]

    const visibleClaims = claims
      .filter(c => filter === 'all' || (filter === 'open' ? ['pending', 'approved'].includes(c.status) : c.status === filter))
      .slice(0, 10)

    return (
      <div className="page">
        <div className="container">
          <div className="page-header">
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999, background: 'var(--primary-50)', color: 'var(--primary)', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                <ShieldCheck size={14} /> Company Command Center
              </div>
              <h1 className="page-title">{org?.name || 'Workspace Overview'}</h1>
              <p className="page-sub">
                Manage employees, configure permissions, and monitor travel expenses · {now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-secondary" onClick={() => navigate('/approvals')}>
                <CheckSquare size={15} /> Review Approvals ({pending.length})
              </button>
              <button className="btn btn-primary" onClick={() => navigate('/team')}>
                <Users size={15} /> Team & Permissions
              </button>
            </div>
          </div>

          {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

          {/* Admin KPI Cards */}
          <div className="rg-4" style={{ marginBottom: 20 }}>
            {adminCards.map((card, i) => (
              <motion.div
                key={card.label}
                className="card stat-card"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
              >
                <div className="stat-label"><span className="stat-dot" style={{ background: card.dot }} />{card.label}</div>
                <div className="stat-value">{loading ? '—' : card.value}</div>
                <div className="stat-foot">{card.foot}</div>
              </motion.div>
            ))}
          </div>

          {/* Quick Setup & Control Cards */}
          <div className="rg-3" style={{ gap: 16, marginBottom: 24 }}>
            <div className="card" style={{ padding: 20, cursor: 'pointer', transition: 'transform 0.15s ease' }} onClick={() => navigate('/team')}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                <div className="icon-tile" style={{ background: 'var(--primary-50)', color: 'var(--primary)' }}><Users size={18} /></div>
                <div>
                  <div style={{ fontWeight: 600 }}>Create Accounts & Permissions</div>
                  <div className="text-muted text-sm">Add employees, managers, and customize 6 permission checkboxes.</div>
                </div>
              </div>
            </div>

            <div className="card" style={{ padding: 20, cursor: 'pointer', transition: 'transform 0.15s ease' }} onClick={() => navigate('/settings')}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                <div className="icon-tile" style={{ background: '#ecfdf5', color: '#10b981' }}><SettingsIcon size={18} /></div>
                <div>
                  <div style={{ fontWeight: 600 }}>Branding & Voucher Settings</div>
                  <div className="text-muted text-sm">Configure office address, logo, voucher titles and 4 signature blocks.</div>
                </div>
              </div>
            </div>

            <div className="card" style={{ padding: 20, cursor: 'pointer', transition: 'transform 0.15s ease' }} onClick={() => navigate('/admin')}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                <div className="icon-tile" style={{ background: '#f0f9ff', color: '#0ea5e9' }}><FileStack size={18} /></div>
                <div>
                  <div style={{ fontWeight: 600 }}>Claims & Disbursement</div>
                  <div className="text-muted text-sm">Review bills, record bKash/Nagad/Bank TrxID, and export Excel.</div>
                </div>
              </div>
            </div>
          </div>

          {/* Company Claims Table */}
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-head">
              <div className="card-title">Recent Company Claims</div>
              <div className="seg">
                {[['all', 'All'], ['open', 'Open'], ['paid', 'Paid'], ['rejected', 'Rejected']].map(([k, l]) => (
                  <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
                ))}
              </div>
            </div>

            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="spinner" /></div>
            ) : visibleClaims.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '48px 20px' }}>
                <FileText size={32} color="var(--text-muted)" style={{ margin: '0 auto 8px' }} />
                <p style={{ fontWeight: 600 }}>No claims submitted yet</p>
                <p className="text-muted text-sm" style={{ marginTop: 4 }}>
                  Once your employees submit TA/DA claims, they will appear here for review and settlement.
                </p>
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th style={{ paddingLeft: 20 }}>Date</th>
                    <th>Employee</th>
                    <th>Purpose of Visit</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right', paddingRight: 20 }}>Total Bill</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleClaims.map(c => (
                    <tr key={c.id}>
                      <td style={{ paddingLeft: 20, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{formatDate(c.claim_date)}</td>
                      <td style={{ fontWeight: 500 }}>{c.employee_name || 'Staff'}</td>
                      <td style={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.purpose || '—'}</td>
                      <td>
                        <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                          {STATUS[c.status]?.label || c.status}
                        </span>
                      </td>
                      <td className="tabular" style={{ textAlign: 'right', paddingRight: 20, fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatBDT(c.total_amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
              <span>Showing {visibleClaims.length} of {claims.length}</span>
              <button className="btn btn-ghost btn-sm" style={{ color: 'var(--primary)' }} onClick={() => navigate('/admin')}>
                Manage all claims in register <ArrowRight size={13} />
              </button>
            </div>
          </div>

        </div>
      </div>
    )
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // EMPLOYEE DASHBOARD (canCreateBill = true)
  // ─────────────────────────────────────────────────────────────────────────────
  const cards = [
    { label: 'Pending reimbursement', value: formatBDT(sum(pending), 0), foot: `${pending.length} claim${pending.length === 1 ? '' : 's'} awaiting approval`, dot: '#F59E0B' },
    { label: 'Approved (awaiting payment)', value: formatBDT(sum(approved), 0), foot: `${approved.length} claim${approved.length === 1 ? '' : 's'}`, dot: '#10B981' },
    { label: `Paid in ${now.getFullYear()}`, value: formatBDT(sum(paidThisMonth), 0), foot: `${paidThisMonth.length} claim${paidThisMonth.length === 1 ? '' : 's'}`, dot: '#0EA5E9' },
    { label: 'Claims this month', value: claims.filter(thisMonth).length, foot: `${claims.length} total all-time`, dot: '#4F46E5' },
  ]

  const visible = claims
    .filter(c => filter === 'all' || (filter === 'open' ? ['pending', 'approved'].includes(c.status) : c.status === filter))
    .slice(0, 8)

  return (
    <div className="page">
      <div className="container">
        <div className="page-header">
          <div>
            <h1 className="page-title">{t(greeting())}, {name}</h1>
            <p className="page-sub">
              Your travel allowance summary · {now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => navigate('/create')}>
            <Plus size={15} /> {t('New claim')}
          </button>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

        <div className="rg-4" style={{ marginBottom: 20 }}>
          {cards.map((card, i) => (
            <motion.div
              key={card.label}
              className="card stat-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <div className="stat-label"><span className="stat-dot" style={{ background: card.dot }} />{t(card.label)}</div>
              <div className="stat-value">{loading ? '—' : card.value}</div>
              <div className="stat-foot">{card.foot}</div>
            </motion.div>
          ))}
        </div>

        <div className={latestPending ? "rg-split" : ""} style={{ display: 'grid', gridTemplateColumns: latestPending ? undefined : '1fr', gap: 20, alignItems: 'start' }}>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-head">
              <div className="card-title">{t('Recent claims')}</div>
              <div className="seg">
                {[['all', 'All'], ['open', 'Open'], ['paid', 'Paid'], ['rejected', 'Rejected']].map(([k, l]) => (
                  <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{t(l)}</button>
                ))}
              </div>
            </div>

            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
                <div className="spinner" style={{ width: 28, height: 28 }} />
              </div>
            ) : visible.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '48px 20px', borderTop: '1px solid var(--border)' }}>
                <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--primary-50)', color: 'var(--primary)', display: 'grid', placeItems: 'center', margin: '0 auto 12px' }}>
                  <FileText size={20} />
                </div>
                <p style={{ fontWeight: 600, marginBottom: 4 }}>{claims.length === 0 ? 'No claims yet' : 'No claims match this filter'}</p>
                <p className="text-muted text-sm">Create a travel claim to get started.</p>
                <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => navigate('/create')}>
                  <Plus size={15} /> {t('New claim')}
                </button>
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th style={{ paddingLeft: 20 }}>{t('Date')}</th>
                    <th>{t('Purpose')}</th>
                    <th>{t('Employee')}</th>
                    <th>{t('Status')}</th>
                    <th style={{ textAlign: 'right', paddingRight: 20 }}>{t('Amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(c => (
                    <tr key={c.id}>
                      <td style={{ paddingLeft: 20, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{formatDate(c.claim_date)}</td>
                      <td style={{ fontWeight: 500, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.purpose || '—'}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>{c.employee_name || '—'}</td>
                      <td>
                        <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                          {t(STATUS[c.status]?.label || c.status)}
                        </span>
                      </td>
                      <td className="tabular" style={{ textAlign: 'right', paddingRight: 20, fontWeight: 500, whiteSpace: 'nowrap' }}>
                        {formatBDT(c.total_amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
              <span>Showing {visible.length} of {claims.length}</span>
              <button className="btn btn-ghost btn-sm" style={{ color: 'var(--primary)' }} onClick={() => navigate('/history')}>
                {t('View all claims')} <ArrowRight size={13} />
              </button>
            </div>
          </div>

          {latestPending && (
            <div className="card" style={{ padding: 20 }}>
              <div className="card-title">{t('Approval progress')}</div>
              <div className="text-muted" style={{ fontSize: 12.5, marginTop: 2, marginBottom: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{latestPending.purpose} · {formatBDT(latestPending.total_amount)}</div>
              <ApprovalChain steps={chain} submittedAt={latestPending.created_at} />
              {(latestPending.policy_flags || []).length > 0 && <div style={{ marginTop: 16 }}><PolicyFlags flags={latestPending.policy_flags} /></div>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
