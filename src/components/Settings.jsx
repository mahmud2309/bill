import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import {
  AlertCircle, CheckCircle2, Building2, FileText,
  Sliders, ShieldCheck, CheckSquare
} from 'lucide-react'

export default function Settings() {
  const { org, refreshProfile } = useAuth()
  const [form, setForm] = useState({
    name: '',
    slug: '',
    address: '',
    phone: '',
    logo_url: '',
    voucher_header: 'Traveling Allowance',
    footer_note: 'System Verified & Formatted Document',
    sig_prepared: 'Prepared By',
    sig_checked: 'Checked By',
    sig_verified: 'Verified By',
    sig_approved: 'Approved By',
    travel_requests: true,
    advances: true,
    mileage: true,
    require_manager_step: true,
    finance_step_min_amount: 0,
  })
  const [msg, setMsg] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (org) {
      const mods = org.enabled_modules || {}
      setForm({
        name: org.name || '',
        slug: org.slug || '',
        address: org.address || '',
        phone: org.phone || '',
        logo_url: org.logo_url || '',
        voucher_header: org.voucher_header || 'Traveling Allowance',
        footer_note: org.footer_note || 'System Verified & Formatted Document',
        sig_prepared: org.sig_prepared_title || 'Prepared By',
        sig_checked: org.sig_checked_title || 'Checked By',
        sig_verified: org.sig_verified_title || 'Verified By',
        sig_approved: org.sig_approved_title || 'Approved By',
        travel_requests: mods.travel_requests !== false,
        advances: mods.advances !== false,
        mileage: mods.mileage !== false,
        require_manager_step: org.require_manager_step ?? true,
        finance_step_min_amount: org.finance_step_min_amount ?? 0,
      })
    }
  }, [org?.id, org?.name])

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMsg(null)

    const enabled_modules = {
      travel_requests: form.travel_requests,
      advances: form.advances,
      mileage: form.mileage,
    }

    const { error } = await supabase.rpc('update_org_branding', {
      p_name: form.name,
      p_slug: form.slug,
      p_address: form.address,
      p_phone: form.phone,
      p_logo_url: form.logo_url,
      p_voucher_header: form.voucher_header,
      p_footer_note: form.footer_note,
      p_sig_prepared: form.sig_prepared,
      p_sig_checked: form.sig_checked,
      p_sig_verified: form.sig_verified,
      p_sig_approved: form.sig_approved,
      p_enabled_modules: enabled_modules,
      p_require_manager: form.require_manager_step,
      p_finance_min: Number(form.finance_step_min_amount) || 0,
    })

    setSaving(false)
    if (error) {
      setMsg({ bad: true, text: error.message })
      return
    }
    setMsg({ text: 'Settings and branding updated successfully!' })
    refreshProfile?.()
  }

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 760 }}>
        <div className="page-header">
          <div>
            <h1 className="page-title">{t('Settings')} & Branding</h1>
            <p className="page-sub">Configure your company identity, official PDF vouchers, and feature modules.</p>
          </div>
        </div>

        {msg && (
          <div className={`alert ${msg.bad ? 'alert-error' : 'alert-success'}`} style={{ marginBottom: 16 }}>
            {msg.bad ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
            {msg.text}
          </div>
        )}

        <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          
          {/* 1. Company Profile & URL */}
          <div className="card" style={{ padding: 24 }}>
            <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Building2 size={16} color="var(--primary)" /> {t('Organization')} Profile & Branding
            </div>

            <div className="grid-2" style={{ gap: 14, marginTop: 16 }}>
              <div className="form-group">
                <label className="form-label">{t('Name')} *</label>
                <input
                  className="form-input"
                  required
                  minLength={2}
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Workspace URL Slug</label>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, padding: '9px 10px', background: 'var(--surface-sunken)', border: '1px solid var(--border)', borderRight: 'none', borderRadius: '6px 0 0 6px', color: 'var(--text-muted)' }}>
                    ?company=
                  </span>
                  <input
                    className="form-input"
                    style={{ borderRadius: '0 6px 6px 0' }}
                    value={form.slug}
                    onChange={e => setForm({ ...form, slug: e.target.value })}
                    placeholder="e.g. your-company"
                  />
                </div>
              </div>
            </div>

            <div className="rg-2" style={{ gap: 14, marginTop: 12 }}>
              <div className="form-group">
                <label className="form-label">Company Office Address (printed on PDF voucher)</label>
                <input
                  className="form-input"
                  placeholder="e.g. House 14, Road 7, Dhanmondi, Dhaka-1209"
                  value={form.address}
                  onChange={e => setForm({ ...form, address: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Contact Phone / Hotline</label>
                <input
                  className="form-input"
                  placeholder="e.g. +880 1711 000000"
                  value={form.phone}
                  onChange={e => setForm({ ...form, phone: e.target.value })}
                />
              </div>
            </div>

            <div className="form-group" style={{ marginTop: 12 }}>
              <label className="form-label">Company Logo URL (optional - shown on login and PDF vouchers)</label>
              <input
                className="form-input"
                placeholder="https://yourdomain.com/logo.png"
                value={form.logo_url}
                onChange={e => setForm({ ...form, logo_url: e.target.value })}
              />
            </div>
          </div>

          {/* 2. Official PDF Voucher Format */}
          <div className="card" style={{ padding: 24 }}>
            <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <FileText size={16} color="var(--primary)" /> PDF Claim Voucher Customization
            </div>
            <p className="text-muted text-sm" style={{ marginTop: 4 }}>
              Customize document titles and Bangladesh 4-signature block for company printouts.
            </p>

            <div className="rg-2" style={{ gap: 14, marginTop: 16 }}>
              <div className="form-group">
                <label className="form-label">Voucher Document Title</label>
                <input
                  className="form-input"
                  value={form.voucher_header}
                  onChange={e => setForm({ ...form, voucher_header: e.target.value })}
                  placeholder="Traveling Allowance"
                />
              </div>
              <div className="form-group">
                <label className="form-label">Footer Note</label>
                <input
                  className="form-input"
                  value={form.footer_note}
                  onChange={e => setForm({ ...form, footer_note: e.target.value })}
                  placeholder="System Verified & Formatted Document"
                />
              </div>
            </div>

            <div style={{ marginTop: 16, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>4-Column Signature Block Titles</div>
              <div className="rg-4" style={{ gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Signature 1 (Left)</label>
                  <input
                    className="form-input"
                    value={form.sig_prepared}
                    onChange={e => setForm({ ...form, sig_prepared: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Signature 2</label>
                  <input
                    className="form-input"
                    value={form.sig_checked}
                    onChange={e => setForm({ ...form, sig_checked: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Signature 3</label>
                  <input
                    className="form-input"
                    value={form.sig_verified}
                    onChange={e => setForm({ ...form, sig_verified: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Signature 4 (Right)</label>
                  <input
                    className="form-input"
                    value={form.sig_approved}
                    onChange={e => setForm({ ...form, sig_approved: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3. Feature Modules (Simple Mode) */}
          <div className="card" style={{ padding: 24 }}>
            <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Sliders size={16} color="var(--primary)" /> Feature Modules (Keep UI Simple)
            </div>
            <p className="text-muted text-sm" style={{ marginTop: 4 }}>
              Disable features your company doesn't need to keep the bill submission process easy for employees:
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
              <label style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.travel_requests}
                  onChange={e => setForm({ ...form, travel_requests: e.target.checked })}
                />
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13.5 }}>Pre-Trip Travel Requests</div>
                  <div className="text-muted text-sm">Allows employees to request approval and advance before a trip.</div>
                </div>
              </label>

              <label style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.advances}
                  onChange={e => setForm({ ...form, advances: e.target.checked })}
                />
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13.5 }}>Cash Advances Tracking</div>
                  <div className="text-muted text-sm">Allows finance to record handover advances and settle them against bills.</div>
                </div>
              </label>

              <label style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.mileage}
                  onChange={e => setForm({ ...form, mileage: e.target.checked })}
                />
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13.5 }}>Vehicle Mileage Calculations</div>
                  <div className="text-muted text-sm">Allows entering KM and ৳/KM rate for bike/car travel claims.</div>
                </div>
              </label>
            </div>
          </div>

          {/* 4. Approval Routing */}
          <div className="card" style={{ padding: 24 }}>
            <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <CheckSquare size={16} color="var(--primary)" /> {t('Approval routing')}
            </div>

            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.require_manager_step}
                onChange={e => setForm({ ...form, require_manager_step: e.target.checked })}
                style={{ marginTop: 3 }}
              />
              <span>
                <span style={{ fontWeight: 500 }}>{t('Manager approves first')}</span>
                <br />
                <span className="text-muted" style={{ fontSize: 12.5 }}>
                  Claims and travel requests go to the employee's line manager before finance review.
                </span>
              </span>
            </label>

            <label className="form-label" style={{ display: 'block', marginTop: 16 }}>
              {t('Finance review from (৳)')}
              <input
                className="form-input"
                type="number"
                min="0"
                value={form.finance_step_min_amount}
                onChange={e => setForm({ ...form, finance_step_min_amount: e.target.value })}
                style={{ maxWidth: 220, display: 'block', marginTop: 6 }}
              />
              <span className="text-muted" style={{ fontSize: 12, fontWeight: 400, display: 'block', marginTop: 4 }}>
                Below this amount the manager's approval is final. 0 = finance reviews everything.
              </span>
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24 }}>
              <button className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save All Settings'}
              </button>
            </div>
          </div>

        </form>
      </div>
    </div>
  )
}
