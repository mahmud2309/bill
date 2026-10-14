import { t } from '../i18n'
import { Check, X } from 'lucide-react'

const ROLE = { manager: 'Line manager', finance: 'Finance' }

// Vertical chain: Submitted → each step. `steps` = claim_approvals rows (+ optional approver_name).
export default function ApprovalChain({ steps = [], submittedAt, compact = false }) {
  const items = [{ key: 's', label: 'Submitted', sub: submittedAt ? new Date(submittedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '', state: 'approved' },
    ...steps.map(s => ({
      key: s.id || s.step_no,
      label: `${t(ROLE[s.role] || s.role)}${s.approver_name ? ` · ${s.approver_name}` : ''}`,
      sub: s.status === 'approved' ? `Approved ${s.acted_at ? new Date(s.acted_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : ''}`
        : s.status === 'rejected' ? `Rejected${s.comment ? ` — ${s.comment}` : ''}`
        : s.status === 'pending' ? 'Waiting for review'
        : s.status === 'skipped' ? 'Skipped' : 'Not started',
      state: s.status,
    }))]
  return (
    <div className={`chain${compact ? ' chain-compact' : ''}`}>
      {items.map(it => (
        <div key={it.key} className={`chain-item chain-${it.state}`}>
          <span className="chain-dot">{it.state === 'approved' ? <Check size={11} strokeWidth={3} /> : it.state === 'rejected' ? <X size={11} strokeWidth={3} /> : null}</span>
          <div><div className="chain-label">{t(it.label)}</div><div className="chain-sub">{it.sub}</div></div>
        </div>
      ))}
    </div>
  )
}

// Inline dots for tables: ✓ ✓ ③
export function ChainDots({ steps = [] }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
      {steps.map((s, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center' }}>
          <span className={`dot dot-${s.status}`} title={`${ROLE[s.role]}: ${s.status}`}>{s.status === 'approved' ? '✓' : s.status === 'rejected' ? '✕' : s.step_no}</span>
          {i < steps.length - 1 && <span style={{ width: 10, height: 1, background: 'var(--border-strong)' }} />}
        </span>
      ))}
    </span>
  )
}
