import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { FileText, Clock, CheckCircle, Banknote, Plus, ArrowRight } from 'lucide-react'

const STATUS = {
  pending:  { label: 'Pending',  cls: 'badge-warning' },
  approved: { label: 'Approved', cls: 'badge-success' },
  rejected: { label: 'Rejected', cls: 'badge-danger' },
}

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export default function Dashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase
      .from('claims')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => {
        if (data) setClaims(data)
        setLoading(false)
      })
  }, [user.id])

  const stats = {
    total:    claims.length,
    pending:  claims.filter(c => c.status === 'pending').length,
    approved: claims.filter(c => c.status === 'approved').length,
    amount:   claims.reduce((s, c) => s + (parseFloat(c.total_amount) || 0), 0),
  }

  const cards = [
    { icon: FileText,     label: 'Total Claims',   value: stats.total,                        color: '#6366f1', bg: 'rgba(99,102,241,0.1)' },
    { icon: Clock,        label: 'Pending',         value: stats.pending,                      color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' },
    { icon: CheckCircle,  label: 'Approved',        value: stats.approved,                     color: '#10b981', bg: 'rgba(16,185,129,0.1)' },
    { icon: Banknote,     label: 'Total Claimed',   value: `Tk ${stats.amount.toFixed(2)}`,    color: '#06b6d4', bg: 'rgba(6,182,212,0.1)' },
  ]

  return (
    <div className="page">
      <div className="container">

        {/* Header */}
        <div className="flex items-center justify-between" style={{ marginBottom: 32 }}>
          <div>
            <h1 style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.03em' }}>
              {greeting()}, {user.email.split('@')[0]}
            </h1>
            <p className="text-muted text-sm" style={{ marginTop: 4 }}>
              {new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => navigate('/create')}>
            <Plus size={15} /> New Claim
          </button>
        </div>

        {/* Stat cards */}
        <div className="grid-4" style={{ marginBottom: 32 }}>
          {cards.map((card, i) => (
            <motion.div
              key={card.label}
              className="glass"
              style={{ padding: 22 }}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.08 }}
            >
              <div style={{ width: 40, height: 40, borderRadius: 10, background: card.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
                <card.icon size={20} color={card.color} />
              </div>
              <div style={{ fontSize: '1.6rem', fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1 }}>{card.value}</div>
              <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginTop: 5 }}>{card.label}</div>
            </motion.div>
          ))}
        </div>

        {/* Recent claims */}
        <div className="glass" style={{ padding: 24 }}>
          <div className="flex items-center justify-between" style={{ marginBottom: 20 }}>
            <h2 style={{ fontWeight: 600 }}>Recent Claims</h2>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate('/history')}>
              View all <ArrowRight size={13} />
            </button>
          </div>

          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
              <div className="spinner" style={{ width: 30, height: 30 }} />
            </div>
          ) : claims.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 20px' }}>
              <FileText size={44} color="var(--text-muted)" style={{ margin: '0 auto 14px', display: 'block' }} />
              <p style={{ fontWeight: 500, marginBottom: 6 }}>No claims yet</p>
              <p className="text-muted text-sm">Create your first travel claim to get started.</p>
              <button className="btn btn-primary" style={{ marginTop: 18 }} onClick={() => navigate('/create')}>
                <Plus size={15} /> New Claim
              </button>
            </div>
          ) : (
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Purpose</th>
                    <th>Employee</th>
                    <th>Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {claims.map(c => (
                    <tr key={c.id}>
                      <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        {c.claim_date ? new Date(c.claim_date).toLocaleDateString('en-GB') : '—'}
                      </td>
                      <td style={{ fontWeight: 500, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.purpose || '—'}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>{c.employee_name || '—'}</td>
                      <td style={{ fontWeight: 600, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
                        Tk {parseFloat(c.total_amount || 0).toFixed(2)}
                      </td>
                      <td>
                        <span className={`badge ${STATUS[c.status]?.cls || 'badge-default'}`}>
                          {STATUS[c.status]?.label || c.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </div>
    </div>
  )
}
