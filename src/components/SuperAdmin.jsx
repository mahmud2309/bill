import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import {
  Building2, Plus, Copy, Check, ShieldCheck, Users,
  FileText, ExternalLink, Power, AlertCircle, Sparkles,
  LogIn, Link as LinkIcon
} from 'lucide-react'

export default function SuperAdmin() {
  const { user, profile, loginWithToken } = useAuth()
  const navigate = useNavigate()
  const [tenants, setTenants] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [switchingId, setSwitchingId] = useState('')
  const [copiedId, setCopiedId] = useState('')

  // Form for new tenant
  const [form, setForm] = useState({
    companyName: '',
    slug: '',
    address: '',
    phone: '',
    adminName: '',
    adminEmail: '',
    adminPassword: '',
  })
  const [createdTenant, setCreatedTenant] = useState(null)

  const loadTenants = async () => {
    setLoading(true)
    setError('')
    try {
      const { data, error: err } = await supabase.rpc('super_list_tenants')
      if (err) throw err
      setTenants(data || [])
    } catch (err) {
      setError(err.message || 'Failed to load client workspaces.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadTenants()
  }, [])

  const handleNameChange = (val) => {
    const slugSuggestion = val
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
    setForm(f => ({ ...f, companyName: val, slug: f.slug || slugSuggestion }))
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    setCreatedTenant(null)

    try {
      const { data: orgId, error: err } = await supabase.rpc('super_create_tenant', {
        p_company_name: form.companyName,
        p_slug: form.slug,
        p_address: form.address,
        p_phone: form.phone,
        p_admin_name: form.adminName || 'Company Admin',
        p_admin_email: form.adminEmail,
        p_admin_password: form.adminPassword,
      })
      if (err) throw err

      let adminToken = null
      try {
        const { data: linkRes } = await supabase.rpc('super_get_tenant_admin_link', { p_org_id: orgId })
        adminToken = linkRes?.token
      } catch (e) {
        console.warn('Could not retrieve new admin token:', e)
      }

      const handoverInfo = {
        companyName: form.companyName,
        slug: form.slug,
        loginUrl: `${window.location.origin}/login?company=${form.slug}`,
        directLoginUrl: adminToken ? `${window.location.origin}/login?company=${form.slug}&token=${adminToken}` : null,
        adminEmail: form.adminEmail,
        adminPassword: form.adminPassword,
        adminToken
      }
      setCreatedTenant(handoverInfo)
      setNotice(`Fresh system "${form.companyName}" provisioned successfully!`)
      setForm({
        companyName: '',
        slug: '',
        address: '',
        phone: '',
        adminName: '',
        adminEmail: '',
        adminPassword: '',
      })
      await loadTenants()
    } catch (err) {
      setError(err.message || 'Failed to provision company workspace.')
    } finally {
      setBusy(false)
    }
  }

  const handleLoginAsTenantAdmin = async (t) => {
    setError('')
    setNotice('')
    setSwitchingId(t.id)

    try {
      let token = t.admin_login_token
      if (!token) {
        const { data: linkRes, error: linkErr } = await supabase.rpc('super_get_tenant_admin_link', { p_org_id: t.id })
        if (linkErr) throw linkErr
        token = linkRes?.token
      }
      if (!token) throw new Error('No login token available for this workspace')

      await loginWithToken(token, '/dashboard', {
        fromRole: 'SuperAdmin',
        fromName: profile?.employee_name || 'Platform Super Admin',
        fromEmail: profile?.email || user.email,
        returnPath: '/platform'
      })
      navigate('/dashboard')
    } catch (err) {
      setError(err.message || 'Failed to sign in as Company Admin')
    } finally {
      setSwitchingId('')
    }
  }

  const handleCopyAdminLink = async (t) => {
    try {
      let token = t.admin_login_token
      if (!token) {
        const { data: linkRes, error: linkErr } = await supabase.rpc('super_get_tenant_admin_link', { p_org_id: t.id })
        if (linkErr) throw linkErr
        token = linkRes?.token
      }
      const directUrl = `${window.location.origin}/login?company=${t.slug || ''}&token=${token}`
      copyToClipboard(directUrl, 'admin_link_' + t.id)
    } catch (err) {
      setError(err.message || 'Failed to generate Admin Login Link')
    }
  }

  const toggleTenant = async (id, currentActive) => {
    try {
      const next = !currentActive
      const { error: err } = await supabase.rpc('super_toggle_tenant', {
        p_org_id: id,
        p_is_active: next,
      })
      if (err) throw err
      setTenants(ts => ts.map(t => t.id === id ? { ...t, is_active: next } : t))
    } catch (err) {
      setError(err.message)
    }
  }

  const copyToClipboard = (text, key) => {
    navigator.clipboard.writeText(text)
    setCopiedId(key)
    setTimeout(() => setCopiedId(''), 2000)
  }

  const totalMembers = tenants.reduce((s, t) => s + (parseInt(t.member_count) || 0), 0)
  const totalClaims = tenants.reduce((s, t) => s + (parseInt(t.claim_count) || 0), 0)

  return (
    <div className="page">
      <div className="container">
        
        {/* Header */}
        <div className="page-header" style={{ alignItems: 'flex-start' }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999, background: 'rgba(79, 70, 229, 0.1)', color: 'var(--primary)', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
              <ShieldCheck size={14} /> Master Platform Control
            </div>
            <h1 className="page-title">SaaS Workspace Management</h1>
            <p className="page-sub">
              Provision fresh client systems under your domain, manage workspaces, and monitor platform usage.
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => { setShowModal(true); setCreatedTenant(null); setError('') }}>
            <Plus size={16} /> Provision Fresh System
          </button>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}
        {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

        {/* KPI Strip */}
        <div className="grid-4" style={{ marginBottom: 24 }}>
          <div className="card stat-card">
            <div className="stat-label"><span className="stat-dot" style={{ background: '#4F46E5' }} />Total Workspaces</div>
            <div className="stat-value">{tenants.length}</div>
            <div className="stat-foot">{tenants.filter(t => t.is_active).length} active</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label"><span className="stat-dot" style={{ background: '#10B981' }} />Active Users</div>
            <div className="stat-value">{totalMembers}</div>
            <div className="stat-foot">Across all client companies</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label"><span className="stat-dot" style={{ background: '#0EA5E9' }} />Total Claims Processed</div>
            <div className="stat-value">{totalClaims}</div>
            <div className="stat-foot">TA/DA vouchers created</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label"><span className="stat-dot" style={{ background: '#F59E0B' }} />Platform Host</div>
            <div className="stat-value" style={{ fontSize: 16, marginTop: 8 }}>{window.location.host}</div>
            <div className="stat-foot">Master domain active</div>
          </div>
        </div>

        {/* Handover Card if just created */}
        {createdTenant && (
          <div className="card" style={{ padding: 20, marginBottom: 24, background: '#f8fafc', border: '1px solid #c7d2fe' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ fontWeight: 600, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={16} /> Client Handover Card (Ready to send to client)
              </div>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const directPart = createdTenant.directLoginUrl ? `\n1-Click Direct Admin Login: ${createdTenant.directLoginUrl}` : ''
                  const text = `🎉 Welcome to your new BillFlow Workspace!\nCompany: ${createdTenant.companyName}\nLogin URL: ${createdTenant.loginUrl}${directPart}\nAdmin Email: ${createdTenant.adminEmail}\nAdmin Password: ${createdTenant.adminPassword}\n\nYou can now sign in, create your employees, and set custom permissions!`
                  copyToClipboard(text, 'handover')
                }}
              >
                {copiedId === 'handover' ? <Check size={14} color="#10B981" /> : <Copy size={14} />} Copy All for WhatsApp/Email
              </button>
            </div>
            <div className="rg-4" style={{ gap: 12 }}>
              <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Workspace Link</div>
                <div style={{ fontWeight: 600, fontSize: 13, wordBreak: 'break-all' }}>{createdTenant.loginUrl}</div>
              </div>
              {createdTenant.directLoginUrl && (
                <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>1-Click Login Link</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <span style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 600 }}>Active link ready</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 6px' }}
                      onClick={() => copyToClipboard(createdTenant.directLoginUrl, 'handover_direct')}
                    >
                      {copiedId === 'handover_direct' ? <Check size={12} color="#10B981" /> : <Copy size={12} />}
                    </button>
                  </div>
                </div>
              )}
              <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Admin Email</div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{createdTenant.adminEmail}</div>
              </div>
              <div style={{ background: '#ffffff', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Initial Password</div>
                <div style={{ fontWeight: 600, fontSize: 13, fontFamily: 'monospace' }}>{createdTenant.adminPassword}</div>
              </div>
            </div>
          </div>
        )}

        {/* Tenant Table */}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-head">
            <div className="card-title">Client Workspaces ({tenants.length})</div>
          </div>
          {loading ? (
            <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div>
          ) : tenants.length === 0 ? (
            <div style={{ padding: 48, textAlign: 'center' }}>
              <Building2 size={36} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
              <p style={{ fontWeight: 600 }}>No client workspaces yet</p>
              <p className="text-muted text-sm" style={{ marginTop: 4 }}>Click "Provision Fresh System" above to create your first client company.</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ paddingLeft: 20 }}>Company & Workspace</th>
                    <th>Admin & Login Link</th>
                    <th>Address / Phone</th>
                    <th style={{ textAlign: 'center' }}>Members</th>
                    <th style={{ textAlign: 'center' }}>Claims</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right', paddingRight: 20 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tenants.map(t => {
                    const clientUrl = `${window.location.origin}/login?company=${t.slug || ''}`
                    const isSwitching = switchingId === t.id
                    return (
                      <tr key={t.id}>
                        <td style={{ paddingLeft: 20 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div className="org-chip-logo" style={{ width: 34, height: 34, fontSize: 14 }}>
                              {t.name ? t.name.slice(0, 1).toUpperCase() : 'C'}
                            </div>
                            <div>
                              <div style={{ fontWeight: 600 }}>{t.name}</div>
                              <div className="text-muted" style={{ fontSize: 11.5 }}>
                                Created {new Date(t.created_at).toLocaleDateString('en-GB')}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                              {t.admin_name || 'Admin'}
                            </div>
                            <div className="text-muted" style={{ fontSize: 11.5 }}>
                              {t.admin_email || '—'}
                            </div>
                            {t.slug && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                                <span style={{ fontSize: 11, background: 'var(--surface-sunken)', padding: '2px 6px', borderRadius: 4, fontFamily: 'monospace' }}>
                                  ?company={t.slug}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: '2px 5px' }}
                                  title="Copy client workspace link"
                                  onClick={() => copyToClipboard(clientUrl, t.id)}
                                >
                                  {copiedId === t.id ? <Check size={11} color="#10B981" /> : <Copy size={11} />}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: '2px 5px' }}
                                  title="Copy 1-Click Admin Login Link"
                                  onClick={() => handleCopyAdminLink(t)}
                                >
                                  {copiedId === 'admin_link_' + t.id ? <Check size={11} color="#10B981" /> : <LinkIcon size={11} />}
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: 12, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.address || '—'}
                          </div>
                          <div className="text-muted" style={{ fontSize: 11 }}>{t.phone || ''}</div>
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{t.member_count}</td>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{t.claim_count}</td>
                        <td>
                          <span className={`badge ${t.is_active ? 'badge-success' : 'badge-danger'}`}>
                            {t.is_active ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right', paddingRight: 20, whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleLoginAsTenantAdmin(t)}
                              disabled={isSwitching}
                              title="Sign in as Company Admin via Login Link"
                              style={{ gap: 5, fontSize: 12 }}
                            >
                              {isSwitching ? (
                                <div className="spinner" style={{ width: 12, height: 12 }} />
                              ) : (
                                <LogIn size={13} />
                              )}
                              <span>Login as Admin</span>
                            </button>
                            <button
                              className={`btn btn-sm ${t.is_active ? 'btn-ghost' : 'btn-secondary'}`}
                              onClick={() => toggleTenant(t.id, t.is_active)}
                              title={t.is_active ? 'Suspend Workspace' : 'Activate Workspace'}
                              style={{ gap: 4, fontSize: 12, padding: '5px 8px' }}
                            >
                              <Power size={13} color={t.is_active ? 'var(--danger)' : 'var(--success)'} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Modal: Provision Fresh System */}
        {showModal && (
          <div className="pdf-modal-backdrop" onClick={() => setShowModal(false)}>
            <div
              className="card"
              style={{ width: '100%', maxWidth: 580, margin: 'auto', maxHeight: '90vh', overflowY: 'auto', padding: '20px 18px' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                <div>
                  <h2 style={{ fontSize: 18, fontWeight: 700 }}>Provision Fresh Client Workspace</h2>
                  <p className="text-muted" style={{ fontSize: 13, marginTop: 2 }}>
                    Creates a fresh company system with an initial Admin account and BD TA/DA defaults.
                  </p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => setShowModal(false)}>✕</button>
              </div>

              <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="form-group">
                  <label className="form-label">Company Name *</label>
                  <input
                    className="form-input"
                    required
                    placeholder="e.g. Meghna Group of Industries"
                    value={form.companyName}
                    onChange={e => handleNameChange(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Workspace URL Slug *</label>
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, padding: '9px 10px', background: 'var(--surface-sunken)', border: '1px solid var(--border)', borderRight: 'none', borderRadius: '6px 0 0 6px', color: 'var(--text-muted)' }}>
                      ?company=
                    </span>
                    <input
                      className="form-input"
                      style={{ borderRadius: '0 6px 6px 0' }}
                      required
                      placeholder="e.g. meghna-group"
                      value={form.slug}
                      onChange={e => setForm({ ...form, slug: e.target.value })}
                    />
                  </div>
                  <span className="text-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                    Unique link for this company: {window.location.origin}/login?company={form.slug || 'slug'}
                  </span>
                </div>

                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Office Address (for PDF voucher)</label>
                    <input
                      className="form-input"
                      placeholder="e.g. Gulshan-1, Dhaka-1212"
                      value={form.address}
                      onChange={e => setForm({ ...form, address: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Contact Phone</label>
                    <input
                      className="form-input"
                      placeholder="e.g. +880 1700 000000"
                      value={form.phone}
                      onChange={e => setForm({ ...form, phone: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, marginTop: 4 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={16} color="var(--primary)" /> First Company Admin Account
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Admin Full Name</label>
                  <input
                    className="form-input"
                    placeholder="e.g. Mahmudul Hasan (Admin)"
                    value={form.adminName}
                    onChange={e => setForm({ ...form, adminName: e.target.value })}
                  />
                </div>

                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Admin Email *</label>
                    <input
                      className="form-input"
                      type="email"
                      required
                      placeholder="admin@clientcompany.com"
                      value={form.adminEmail}
                      onChange={e => setForm({ ...form, adminEmail: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Admin Initial Password *</label>
                    <input
                      className="form-input"
                      type="text"
                      required
                      minLength={6}
                      placeholder="e.g. Pass@12345"
                      value={form.adminPassword}
                      onChange={e => setForm({ ...form, adminPassword: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? <div className="spinner" /> : 'Provision System Now'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

      </div>
    </div>
  )
}
