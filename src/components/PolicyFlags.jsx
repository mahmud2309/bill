import { AlertTriangle, CheckCircle2 } from 'lucide-react'

export default function PolicyFlags({ flags, compact = false, emptyText = 'Within policy' }) {
  const list = Array.isArray(flags) ? flags : []
  if (!list.length) return compact ? <span className="flag flag-ok"><CheckCircle2 size={12} />{emptyText}</span> : null
  if (compact) {
    return (
      <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
        {list.map((f, i) => <span key={i} className={`flag ${f.severity === 'violation' ? 'flag-bad' : 'flag-warn'}`} title={f.message}>{f.message}</span>)}
      </span>
    )
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {list.map((f, i) => (
        <div key={i} className={`alert ${f.severity === 'violation' ? 'alert-error' : 'alert-warning'}`} style={{ alignItems: 'flex-start' }}>
          <AlertTriangle size={15} style={{ marginTop: 2, flexShrink: 0 }} />
          <div><div style={{ fontWeight: 600 }}>{f.message}</div>{f.over ? <div style={{ fontSize: 12, opacity: .8 }}>Over by ৳{f.over}</div> : null}</div>
        </div>
      ))}
    </div>
  )
}
