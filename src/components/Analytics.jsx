import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { AlertCircle, AlertTriangle, FileSpreadsheet, FileText, Plus, Trash2 } from 'lucide-react'
import { formatBDT } from '../utils/format'
import { t } from '../i18n'
import { exportXLSX, exportCSV, CLAIM_COLUMNS } from '../utils/exportData'

const iso = (d) => d.toISOString().slice(0, 10)
const lakh = (n) => { n = Number(n) || 0; return Math.abs(n) >= 1e5 ? `৳ ${(n / 1e5).toFixed(n >= 1e7 ? 0 : 2).replace(/\.?0+$/, '')}L` : formatBDT(n, 0) }
const pct = (a, b) => b ? Math.round((a / b) * 1000) / 10 : 0
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CATS = [['transport', 'Transport', '#4F46E5'], ['hotel', 'Hotel', '#818CF8'], ['meals', 'Meals', '#C7D2FE'], ['mileage', 'Mileage', '#A5B4FC'], ['other', 'Other', '#E2E8F0']]

function range(period) {
  const now = new Date(); const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  if (period === 'FY') { // Bangladesh fiscal year: July–June
    const y = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1
    return [new Date(y, 6, 1), new Date(y + 1, 5, 30)]
  }
  const n = { '1M': 1, '3M': 3, '6M': 6 }[period]
  return [new Date(now.getFullYear(), now.getMonth() - n + 1, 1), end]
}

function LineChart({ data }) {
  const W = 560, H = 210, P = { l: 44, r: 10, t: 14, b: 26 }
  const raw = Math.max(1, ...data.flatMap(d => [Number(d.actual), Number(d.budget)]))
  const mag = Math.pow(10, Math.floor(Math.log10(raw / 3))); const step = [1, 2, 2.5, 4, 5, 10].map(m => m * mag).find(s => s * 3 >= raw) || mag * 10
  const max = step * 3
  const x = (i) => P.l + (data.length <= 1 ? (W - P.l - P.r) / 2 : i * (W - P.l - P.r) / (data.length - 1))
  const y = (v) => H - P.b - (Number(v) / max) * (H - P.t - P.b)
  const line = (k) => data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d[k])}`).join(' ')
  const [hover, setHover] = useState(null)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} onMouseLeave={() => setHover(null)}>
      <defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#6366F1" stopOpacity=".22" /><stop offset="1" stopColor="#6366F1" stopOpacity="0" /></linearGradient></defs>
      {[0, 1, 2, 3].map(f => <g key={f}><line x1={P.l} x2={W - P.r} y1={y(step * f)} y2={y(step * f)} stroke="#EEF0F4" /><text x={P.l - 6} y={y(step * f) + 4} fontSize="10" textAnchor="end" fill="#94A3B8">{f === 0 ? '0' : lakh(step * f).replace('৳ ', '')}</text></g>)}
      {data.length > 0 && <path d={`${line('actual')} L${x(data.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`} fill="url(#ga)" />}
      <path d={line('budget')} fill="none" stroke="#94A3B8" strokeDasharray="4 4" strokeWidth="1.5" />
      <path d={line('actual')} fill="none" stroke="#4F46E5" strokeWidth="2.2" />
      {data.map((d, i) => <g key={i} onMouseEnter={() => setHover(i)}>
        <rect x={x(i) - 20} y={P.t} width="40" height={H - P.t - P.b} fill="transparent" />
        <circle cx={x(i)} cy={y(d.actual)} r="4" fill="#fff" stroke="#4F46E5" strokeWidth="2" />
        <text x={x(i)} y={H - 8} fontSize="10.5" textAnchor="middle" fill="#64748B">{MONTHS[new Date(d.month + 'T00:00:00').getMonth()]}</text>
      </g>)}
      {hover != null && <g><rect x={x(hover) - 52} y={y(data[hover].actual) - 34} width="104" height="22" rx="5" fill="#0F172A" /><text x={x(hover)} y={y(data[hover].actual) - 19} fontSize="10.5" textAnchor="middle" fill="#fff">{MONTHS[new Date(data[hover].month + 'T00:00:00').getMonth()]} · {lakh(data[hover].actual)}</text></g>}
    </svg>
  )
}

function Donut({ parts, total }) {
  const R = 52, C = 2 * Math.PI * R; let acc = 0
  return (
    <svg viewBox="0 0 140 140" width="140" height="140">
      <circle cx="70" cy="70" r={R} fill="none" stroke="#F1F5F9" strokeWidth="18" />
      {parts.filter(p => p.value > 0).map(p => { const len = (p.value / (total || 1)) * C; const el = <circle key={p.key} cx="70" cy="70" r={R} fill="none" stroke={p.color} strokeWidth="18" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />; acc += len; return el })}
      <text x="70" y="70" textAnchor="middle" fontSize="15" fontWeight="600" fill="#0F172A">{lakh(total).replace('৳ ', '৳')}</text>
      <text x="70" y="86" textAnchor="middle" fontSize="9.5" fill="#64748B">{t('by category')}</text>
    </svg>
  )
}

function Bars({ rows }) {
  const max = Math.max(1, ...rows.flatMap(r => [Number(r.actual), Number(r.budget)]))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {rows.map(r => { const over = r.budget > 0 && r.actual > r.budget; return (
        <div key={r.name} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 130px', alignItems: 'center', gap: 10, fontSize: 13 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.name}>{r.name}</span>
          <div style={{ position: 'relative', height: 12, background: '#F1F5F9', borderRadius: 4 }}>
            <div style={{ width: `${(r.actual / max) * 100}%`, height: '100%', borderRadius: 4, background: over ? '#F43F5E' : '#4F46E5' }} />
            {r.budget > 0 && <div style={{ position: 'absolute', top: -4, bottom: -4, left: `${(r.budget / max) * 100}%`, width: 2, background: '#0F172A' }} title={`Budget ${lakh(r.budget)}`} />}
          </div>
          <span className="tabular" style={{ textAlign: 'right' }}><strong>{lakh(r.actual)}</strong>{r.budget > 0 && <span className="text-muted"> / {lakh(r.budget).replace('৳ ', '')}</span>}</span>
        </div>) })}
      {rows.length === 0 && <div className="text-muted" style={{ fontSize: 13 }}>{t('No entries')}</div>}
    </div>
  )
}

export default function Analytics() {
  const { org, user } = useAuth()
  const [period, setPeriod] = useState('6M')
  const [data, setData] = useState(null)
  const [budgets, setBudgets] = useState([])
  const [error, setError] = useState('')
  const [bf, setBf] = useState(null)
  const [from, to] = useMemo(() => range(period), [period])

  const load = async () => {
    setError('')
    const [a, b] = await Promise.all([
      supabase.rpc('spend_analytics', { p_from: iso(from), p_to: iso(to) }),
      supabase.from('budgets').select('*').order('month', { ascending: false }),
    ])
    if (a.error) setError(a.error.message)
    setData(a.data || null); setBudgets(b.data || [])
  }
  useEffect(() => { if (org) load() }, [org?.id, period])

  const cat = data?.by_category || {}
  const catTotal = Object.values(cat).reduce((s, v) => s + Number(v), 0)
  const parts = CATS.map(([key, label, color]) => ({ key, label, color, value: Number(cat[key] || 0) }))
  const delta = data && data.previous_total > 0 ? pct(data.total - data.previous_total, data.previous_total) : null
  const used = data ? pct(data.total, data.budget) : 0
  const worst = (data?.by_department || []).filter(d => d.budget > 0 && d.actual > d.budget).sort((a, b) => b.actual / b.budget - a.actual / a.budget)[0]

  const exportAll = async (kind) => {
    const { data: claims } = await supabase.from('claims').select('*').gte('claim_date', iso(from)).lte('claim_date', iso(to)).order('claim_date')
    if (kind === 'csv') return exportCSV(claims || [], CLAIM_COLUMNS, 'billflow-claims')
    const kv = (k, v) => ({ k, v })
    const two = [{ label: 'Item', value: r => r.k }, { label: 'Value', value: r => r.v }]
    const ab = [{ label: 'Name', value: r => r.name, width: 22 }, { label: 'Actual', value: r => Number(r.actual) }, { label: 'Budget', value: r => Number(r.budget) }, { label: 'Variance', value: r => Number(r.actual) - Number(r.budget) }]
    await exportXLSX([
      { name: 'Summary', columns: two, rows: [kv('Organization', org.name), kv('From', iso(from)), kv('To', iso(to)), kv('Total spend', Number(data.total)), kv('Budget', Number(data.budget)), kv('Claims', data.claims), kv('Flagged claims', data.flagged), kv('Previous period', Number(data.previous_total))] },
      { name: 'Monthly', columns: [{ label: 'Month', value: r => r.month }, { label: 'Actual', value: r => Number(r.actual) }, { label: 'Budget', value: r => Number(r.budget) }], rows: data.monthly },
      { name: 'Departments', columns: ab, rows: data.by_department },
      { name: 'Projects', columns: ab, rows: data.by_project },
      { name: 'Categories', columns: two, rows: parts.map(p => kv(p.label, p.value)) },
      { name: 'Top travellers', columns: [{ label: 'Name', value: r => r.name, width: 22 }, { label: 'Department', value: r => r.department }, { label: 'Claims', value: r => r.trips }, { label: 'Amount', value: r => Number(r.amount) }], rows: data.top_travellers },
      { name: 'Claims', columns: CLAIM_COLUMNS, rows: claims || [] },
    ], 'billflow-analytics')
  }

  const saveBudget = async (e) => {
    e.preventDefault(); setError('')
    const { error: err } = await supabase.from('budgets').insert({ org_id: org.id, month: bf.month + '-01', department: bf.department || null, project: bf.project || null, amount: Number(bf.amount), created_by: user.id })
    if (err) setError(err.message.includes('budgets_uniq') ? 'A budget for that month / department / project already exists' : err.message); else { setBf(null); load() }
  }
  const delBudget = async (id) => { const { error: err } = await supabase.from('budgets').delete().eq('id', id); if (err) setError(err.message); else load() }

  const card = { padding: 20 }
  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Travel spend analytics')}</h1>
          <p className="page-sub">{from.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })} – {to.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })} · {t('All')} · BDT</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="seg card" style={{ padding: 3 }}>{['1M', '3M', '6M', 'FY'].map(p => <button key={p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{p}</button>)}</div>
          <button className="btn btn-secondary" onClick={() => exportAll('csv')} disabled={!data}><FileText size={14} />CSV</button>
          <button className="btn btn-secondary" onClick={() => exportAll('xlsx')} disabled={!data}><FileSpreadsheet size={14} />{t('Export Excel')}</button>
        </div>
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}
      {!data ? <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : <>
        <div className="kpi-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 16, marginBottom: 20 }}>
          {[
            [t('Total spend'), lakh(data.total), delta == null ? null : <span style={{ color: delta > 0 ? '#E11D48' : '#059669' }}>{delta > 0 ? '▲' : '▼'} {Math.abs(delta)}%</span>, `vs ${lakh(data.previous_total)} last period`],
            [t('Budget used'), data.budget ? `${Math.round(used)}%` : '—', data.budget ? <span style={{ color: used > 100 ? '#E11D48' : '#059669' }}>{lakh(Math.abs(data.budget - data.total))} {used > 100 ? 'over' : 'left'}</span> : null, data.budget ? `of ${lakh(data.budget)} allocated` : 'No budget set for this period'],
            [t('Avg. cost / claim'), formatBDT(data.claims ? data.total / data.claims : 0, 0), null, `${data.claims} claims`],
            [t('Policy breaches'), `${pct(data.flagged, data.claims)}%`, null, `${data.flagged} claims flagged`],
          ].map(([l, v, d, s]) => (
            <div key={l} className="card" style={{ padding: 18 }}>
              <div className="text-muted" style={{ fontSize: 13 }}>{l}</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 6 }}><span className="tabular" style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>{v}</span><span style={{ fontSize: 12.5, fontWeight: 500 }}>{d}</span></div>
              <div className="text-muted" style={{ fontSize: 12.5, marginTop: 4 }}>{s}</div>
            </div>
          ))}
        </div>

        <div className="split" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.15fr) minmax(0,1fr)', gap: 20, marginBottom: 20 }}>
          <div className="card" style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><div className="card-title">{t('Monthly spend vs budget')}</div>
              <span style={{ fontSize: 12, display: 'flex', gap: 12 }}><span style={{ color: '#4F46E5' }}>— {t('Actual')}</span><span className="text-muted">┄ {t('Budget')}</span></span></div>
            <div style={{ marginTop: 10 }}><LineChart data={data.monthly} /></div>
          </div>
          <div className="card" style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><div className="card-title">{t('Budget vs actual by department')}</div><span className="text-muted" style={{ fontSize: 12 }}>▮ budget line</span></div>
            <div style={{ marginTop: 16 }}><Bars rows={data.by_department.slice(0, 7)} /></div>
            {worst && <div className="alert alert-error" style={{ marginTop: 16, fontSize: 12.5 }}><AlertTriangle size={14} />{worst.name} is {Math.round(pct(worst.actual - worst.budget, worst.budget))}% over budget.</div>}
          </div>
        </div>

        <div className="split" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.2fr)', gap: 20, marginBottom: 20 }}>
          <div className="card" style={{ ...card, display: 'flex', gap: 24, alignItems: 'center' }}>
            <Donut parts={parts} total={catTotal} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {parts.map(p => <div key={p.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: p.color }} /><span style={{ flex: 1 }}>{t(p.label)}</span>
                <span className="text-muted tabular">{lakh(p.value)}</span><strong className="tabular" style={{ width: 42, textAlign: 'right' }}>{Math.round(pct(p.value, catTotal))}%</strong></div>)}
            </div>
          </div>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-head"><div className="card-title">{t('Top travellers')}</div></div>
            <table><tbody>
              {data.top_travellers.slice(0, 5).map(r => <tr key={r.name}><td style={{ paddingLeft: 20, fontWeight: 500 }}>{r.name}</td><td className="text-muted">{r.department}</td><td className="text-muted">{r.trips} {t('trips')}</td><td className="tabular" style={{ textAlign: 'right', paddingRight: 20, fontWeight: 500 }}>{formatBDT(r.amount, 0)}</td></tr>)}
              {data.top_travellers.length === 0 && <tr><td style={{ padding: 20 }} className="text-muted">{t('No entries')}</td></tr>}
            </tbody></table>
          </div>
        </div>

        <div className="split" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 20 }}>
          <div className="card" style={card}>
            <div className="card-title">{t('Spend by project')}</div>
            <div style={{ marginTop: 16 }}><Bars rows={data.by_project.slice(0, 8)} /></div>
          </div>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-head"><div className="card-title">{t('Budgets')}</div>
              {!bf && <button className="btn btn-secondary btn-sm" onClick={() => setBf({ month: iso(new Date()).slice(0, 7), department: '', project: '', amount: '' })}><Plus size={13} />{t('Add budget')}</button>}</div>
            {bf && <form onSubmit={saveBudget} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr auto', gap: 6, padding: '0 20px 14px' }}>
              <input className="form-input" type="month" required value={bf.month} onChange={e => setBf({ ...bf, month: e.target.value })} aria-label={t('Month')} />
              <input className="form-input" placeholder={t('Department')} value={bf.department} onChange={e => setBf({ ...bf, department: e.target.value })} />
              <input className="form-input" placeholder={t('Project')} value={bf.project} onChange={e => setBf({ ...bf, project: e.target.value })} />
              <input className="form-input" type="number" min="0" required placeholder="৳" value={bf.amount} onChange={e => setBf({ ...bf, amount: e.target.value })} />
              <div style={{ display: 'flex', gap: 4 }}><button className="btn btn-primary btn-sm">{t('Save')}</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setBf(null)}>×</button></div>
            </form>}
            <div style={{ maxHeight: 260, overflowY: 'auto' }}>
              <table>
                <thead><tr><th style={{ paddingLeft: 20 }}>{t('Month')}</th><th>{t('Department')}</th><th>{t('Project')}</th><th style={{ textAlign: 'right' }}>{t('Budget')}</th><th style={{ paddingRight: 20 }} /></tr></thead>
                <tbody>
                  {budgets.map(b => <tr key={b.id}><td style={{ paddingLeft: 20 }}>{MONTHS[new Date(b.month + 'T00:00:00').getMonth()]} {b.month.slice(0, 4)}</td><td>{b.department || <span className="text-muted">{t('Whole organization')}</span>}</td><td>{b.project || <span className="text-muted">—</span>}</td><td className="tabular" style={{ textAlign: 'right' }}>{formatBDT(b.amount, 0)}</td><td style={{ paddingRight: 20, textAlign: 'right' }}><button className="btn btn-ghost btn-sm" onClick={() => delBudget(b.id)} aria-label={t('Delete')}><Trash2 size={12} /></button></td></tr>)}
                  {budgets.length === 0 && <tr><td colSpan={5} style={{ padding: 20 }} className="text-muted">Add monthly budgets per department or project to compare against actual spend.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </>}
    </div></div>
  )
}
