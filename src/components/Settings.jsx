import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { AlertCircle, CheckCircle2, Building2 } from 'lucide-react'

// Organization settings (admin only; enforced by update_org_settings in 009).
export default function Settings() {
  const { org, refreshProfile } = useAuth()
  const [form, setForm] = useState({ name: '', require_manager_step: true, finance_step_min_amount: 0 })
  const [msg, setMsg] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (org) setForm({ name: org.name || '', require_manager_step: org.require_manager_step ?? true, finance_step_min_amount: org.finance_step_min_amount ?? 0 })
  }, [org?.id, org?.name])

  const save = async (e) => {
    e.preventDefault(); setSaving(true); setMsg(null)
    const { error } = await supabase.rpc('update_org_settings', {
      p_name: form.name, p_require_manager: form.require_manager_step, p_finance_min: Number(form.finance_step_min_amount) || 0,
    })
    setSaving(false)
    if (error) { setMsg({ bad: true, text: error.message }); return }
    setMsg({ text: 'Settings saved' }); refreshProfile?.()
  }

  return (
    <div className="page"><div className="container" style={{ maxWidth: 720 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Settings')}</h1>
          <p className="page-sub">Organization name and approval routing.</p>
        </div>
      </div>
      {msg && <div className={`alert ${msg.bad ? 'alert-error' : 'alert-success'}`} style={{ marginBottom: 16 }}>{msg.bad ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}{msg.text}</div>}
      <form className="card" style={{ padding: 24 }} onSubmit={save}>
        <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Building2 size={16} color="var(--primary)" />{t('Organization')}</div>
        <label className="form-label" style={{ display: 'block', marginTop: 14 }}>{t('Name')}
          <input className="form-input" required minLength={2} maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        </label>
        <div className="card-title" style={{ marginTop: 24 }}>{t('Approval routing')}</div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={form.require_manager_step} onChange={e => setForm({ ...form, require_manager_step: e.target.checked })} style={{ marginTop: 3 }} />
          <span><span style={{ fontWeight: 500 }}>{t('Manager approves first')}</span><br /><span className="text-muted" style={{ fontSize: 12.5 }}>Claims and travel requests go to the employee's manager before finance.</span></span>
        </label>
        <label className="form-label" style={{ display: 'block', marginTop: 16 }}>{t('Finance review from (৳)')}
          <input className="form-input" type="number" min="0" value={form.finance_step_min_amount} onChange={e => setForm({ ...form, finance_step_min_amount: e.target.value })} style={{ maxWidth: 220, display: 'block', marginTop: 6 }} />
          <span className="text-muted" style={{ fontSize: 12, fontWeight: 400, display: 'block', marginTop: 4 }}>Below this amount the manager's approval is final. 0 = finance reviews everything.</span>
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
          <button className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>
        </div>
      </form>
    </div></div>
  )
}
