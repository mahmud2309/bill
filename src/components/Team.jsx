import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import {
  UserPlus, Copy, Check, Trash2, Save, AlertCircle,
  Shield, KeyRound, Sparkles, CheckSquare, Edit3, Smartphone,
  LogIn, Link as LinkIcon
} from 'lucide-react'
import {
  ROLE_LABELS, PERMISSION_KEYS, DEFAULT_ROLE_PERMISSIONS,
  BD_PAYMENT_METHODS
} from '../utils/roles'
import CsvImport from './CsvImport'

const ROLES = ['user', 'manager', 'finance', 'admin']

export default function Team() {
  const { user, profile, org, loginWithToken } = useAuth()
  const navigate = useNavigate()
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [switchingId, setSwitchingId] = useState('')
  const [copiedId, setCopiedId] = useState('')

  // Create User Form State
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [createdInfo, setCreatedInfo] = useState(null)
  const [newUser, setNewUser] = useState({
    name: '',
    staffId: '',
    email: '',
    password: '',
    phone: '',
    mfsProvider: 'bkash',
    mfsNumber: '',
    role: 'user',
    managerId: '',
    grade: '',
    designation: '',
    department: '',
    permissions: { ...DEFAULT_ROLE_PERMISSIONS.user }
  })

  // Edit Member Permissions Modal
  const [editingMember, setEditingMember] = useState(null)
  const [resetPwMember, setResetPwMember] = useState(null)
  const [newPasswordVal, setNewPasswordVal] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    const { data, error: mErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('org_id', org.id)
      .or('is_super_admin.is.null,is_super_admin.eq.false')
      .order('employee_name')

    if (mErr) setError(mErr.message)
    const cleanMembers = (data || []).filter(m => !m.is_super_admin)
    setMembers(cleanMembers)
    setLoading(false)
  }

  useEffect(() => {
    if (org?.id) load()
  }, [org?.id])

  const nameOf = (m) => m.employee_name || m.email

  // Handle role change in create modal
  const handleRoleChange = (selectedRole) => {
    const defaultPerms = DEFAULT_ROLE_PERMISSIONS[selectedRole] || DEFAULT_ROLE_PERMISSIONS.user
    setNewUser(u => ({
      ...u,
      role: selectedRole,
      permissions: { ...defaultPerms }
    }))
  }

  const togglePermission = (key) => {
    if (newUser.role === 'admin' && key === 'can_create_bill') return // Admin cannot create bills
    setNewUser(u => ({
      ...u,
      permissions: {
        ...u.permissions,
        [key]: !u.permissions[key]
      }
    }))
  }

  const handleCreateUser = async (e) => {
    e.preventDefault()
    setBusy('create')
    setError('')
    setNotice('')
    setCreatedInfo(null)

    try {
      const { data: newUserId, error: err } = await supabase.rpc('admin_create_user', {
        p_email: newUser.email,
        p_password: newUser.password,
        p_name: newUser.name,
        p_staff_id: newUser.staffId,
        p_designation: newUser.designation,
        p_department: newUser.department,
        p_phone: newUser.phone,
        p_mfs_provider: newUser.mfsProvider,
        p_mfs_number: newUser.mfsNumber,
        p_role: newUser.role,
        p_manager_id: newUser.managerId || null,
        p_grade: newUser.grade,
        p_permissions: newUser.permissions,
      })

      if (err) throw err

      let employeeToken = null
      try {
        const { data: linkRes } = await supabase.rpc('admin_get_user_login_link', {
          p_user_id: newUserId,
          p_redirect: '/profile'
        })
        employeeToken = linkRes?.token
      } catch (e) {
        console.warn('Could not fetch new employee login link:', e)
      }

      setCreatedInfo({
        name: newUser.name,
        email: newUser.email,
        password: newUser.password,
        role: ROLE_LABELS[newUser.role],
        loginUrl: `${window.location.origin}/login?company=${org?.slug || ''}`,
        directLoginUrl: employeeToken ? `${window.location.origin}/login?token=${employeeToken}&redirect=/profile` : null,
        employeeToken
      })

      setNotice(`User account "${newUser.name}" created successfully!`)
      setNewUser({
        name: '',
        staffId: '',
        email: '',
        password: '',
        phone: '',
        mfsProvider: 'bkash',
        mfsNumber: '',
        role: 'user',
        managerId: '',
        grade: '',
        designation: '',
        department: '',
        permissions: { ...DEFAULT_ROLE_PERMISSIONS.user }
      })
      setShowCreateModal(false)
      await load()
    } catch (err) {
      setError(err.message || 'Failed to create user account.')
    } finally {
      setBusy('')
    }
  }

  const handleLoginAsEmployee = async (m) => {
    setError('')
    setNotice('')
    setSwitchingId(m.id)
    try {
      const { data: linkRes, error: linkErr } = await supabase.rpc('admin_get_user_login_link', {
        p_user_id: m.id,
        p_redirect: '/profile'
      })
      if (linkErr) throw linkErr
      const token = linkRes?.token
      if (!token) throw new Error('No login token generated for member')

      await loginWithToken(token, '/profile', {
        fromRole: 'Company Admin',
        fromName: profile?.employee_name || 'Company Admin',
        fromEmail: profile?.email || user.email,
        returnPath: '/team'
      })
      navigate('/profile')
    } catch (err) {
      setError(err.message || 'Failed to switch to employee profile')
    } finally {
      setSwitchingId('')
    }
  }

  const handleCopyEmployeeLink = async (m) => {
    try {
      const { data: linkRes, error: linkErr } = await supabase.rpc('admin_get_user_login_link', {
        p_user_id: m.id,
        p_redirect: '/profile'
      })
      if (linkErr) throw linkErr
      const token = linkRes?.token
      const url = `${window.location.origin}/login?token=${token}&redirect=/profile`
      copyToClipboard(url, 'emp_link_' + m.id)
    } catch (err) {
      setError(err.message || 'Failed to generate Employee Login Link')
    }
  }

  // Save updated member permissions
  const handleSaveMemberPermissions = async (e) => {
    e.preventDefault()
    if (!editingMember) return
    setBusy(editingMember.id)
    setError('')
    setNotice('')

    try {
      const { error: err } = await supabase.rpc('update_member_permissions', {
        p_user_id: editingMember.id,
        p_role: editingMember.role,
        p_manager_id: editingMember.manager_id || null,
        p_grade: editingMember.grade,
        p_permissions: editingMember.permissions,
        p_is_active: editingMember.is_active !== false,
        p_designation: editingMember.designation,
        p_department: editingMember.department,
        p_phone: editingMember.phone,
        p_mfs_provider: editingMember.mfs_provider,
        p_mfs_number: editingMember.mfs_number,
      })

      if (err) throw err
      setNotice(`Updated permissions for ${nameOf(editingMember)}`)
      setEditingMember(null)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  // Reset user password
  const handleResetPassword = async (e) => {
    e.preventDefault()
    if (!resetPwMember) return
    setBusy('pw_' + resetPwMember.id)
    setError('')
    setNotice('')

    try {
      const { error: err } = await supabase.rpc('admin_reset_user_password', {
        p_user_id: resetPwMember.id,
        p_new_password: newPasswordVal,
      })
      if (err) throw err
      setNotice(`Password reset for ${nameOf(resetPwMember)}. New password: ${newPasswordVal}`)
      setResetPwMember(null)
      setNewPasswordVal('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const removeMember = async (m) => {
    if (!window.confirm(`Remove ${nameOf(m)} from ${org.name}? Their existing claims stay with the organization.`)) return
    setBusy(m.id)
    const { error: err } = await supabase.rpc('remove_member', { p_user: m.id })
    setBusy('')
    if (err) setError(err.message); else load()
  }

  const copyToClipboard = (text, key) => {
    navigator.clipboard.writeText(text)
    setCopiedId(key)
    setTimeout(() => setCopiedId(''), 2000)
  }

  const managers = members.filter(m => ['manager', 'finance', 'admin'].includes(m.role))

  return (
    <div className="page">
      <div className="container">
        
        {/* Page Header */}
        <div className="page-header">
          <div>
            <h1 className="page-title">{t('Team')} & Permissions</h1>
            <p className="page-sub">
              {org?.name} · {members.length} member{members.length === 1 ? '' : 's'} · direct account creation & granular permissions
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" onClick={() => { setShowCreateModal(true); setError('') }}>
              <UserPlus size={15} /> Create User Account
            </button>
          </div>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}
        {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

        {/* Handover Card if user just created */}
        {createdInfo && (
          <div className="card" style={{ padding: 18, marginBottom: 20, background: '#f8fafc', border: '1px solid #c7d2fe' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ fontWeight: 600, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={16} /> User Account Created (Ready to send to employee)
              </div>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const directPart = createdInfo.directLoginUrl ? `\n1-Click Profile Login: ${createdInfo.directLoginUrl}` : ''
                  const text = `Hello ${createdInfo.name},\nYour ${org?.name || 'Company'} BillFlow account is ready!\nLogin URL: ${createdInfo.loginUrl}${directPart}\nEmail: ${createdInfo.email}\nPassword: ${createdInfo.password}\nRole: ${createdInfo.role}\n\nPlease sign in to submit and track your travel claims.`
                  copyToClipboard(text, 'created_handover')
                }}
              >
                {copiedId === 'created_handover' ? <Check size={13} color="#10B981" /> : <Copy size={13} />} Copy Credentials for WhatsApp
              </button>
            </div>
            <div className="rg-4" style={{ gap: 10 }}>
              <div style={{ background: '#ffffff', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Email</div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{createdInfo.email}</div>
              </div>
              <div style={{ background: '#ffffff', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Password</div>
                <div style={{ fontWeight: 600, fontSize: 13, fontFamily: 'monospace' }}>{createdInfo.password}</div>
              </div>
              <div style={{ background: '#ffffff', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Role</div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{createdInfo.role}</div>
              </div>
              {createdInfo.directLoginUrl && (
                <div style={{ background: '#ffffff', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>1-Click Login Link</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <span style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 600 }}>Active link ready</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 5px' }}
                      title="Copy 1-Click Employee Login Link"
                      onClick={() => copyToClipboard(createdInfo.directLoginUrl, 'created_direct')}
                    >
                      {copiedId === 'created_direct' ? <Check size={11} color="#10B981" /> : <Copy size={11} />}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Members Directory */}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-head">
            <div className="card-title">Employee Directory & Access Control</div>
          </div>
          {loading ? (
            <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ paddingLeft: 20 }}>Employee</th>
                    <th>Role</th>
                    <th>Mobile / Payment (MFS)</th>
                    <th>Permissions</th>
                    <th>Reports To</th>
                    <th>Status</th>
                    <th style={{ paddingRight: 20, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map(m => {
                    const isSelf = m.id === user.id
                    const perms = m.permissions || {}
                    return (
                      <tr key={m.id}>
                        <td style={{ paddingLeft: 20, whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 600 }}>
                            {nameOf(m)} {isSelf && <span className="text-muted">(you)</span>}
                          </div>
                          <div className="text-muted" style={{ fontSize: 12 }}>
                            {m.email} {m.employee_id ? `· ID: ${m.employee_id}` : ''} {m.designation ? `· ${m.designation}` : ''}
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${m.role === 'admin' ? 'badge-info' : m.role === 'finance' ? 'badge-success' : 'badge-default'}`}>
                            {ROLE_LABELS[m.role] || m.role}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontSize: 12.5 }}>{m.phone || '—'}</div>
                          {m.mfs_number && (
                            <div className="text-muted" style={{ fontSize: 11 }}>
                              {BD_PAYMENT_METHODS[m.mfs_provider] || m.mfs_provider}: {m.mfs_number}
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxWidth: 220 }}>
                            {m.role === 'admin' ? (
                              <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 4, background: 'var(--primary-50)', color: 'var(--primary)', fontWeight: 600 }}>
                                Admin Access (No Bills)
                              </span>
                            ) : (
                              <>
                                {perms.can_create_bill !== false && <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 4, background: '#f1f5f9', color: '#334155' }}>Create</span>}
                                {perms.can_approve_bill && <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 4, background: '#ecfdf5', color: '#047857', fontWeight: 600 }}>Approve</span>}
                                {perms.can_disburse_payment && <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 4, background: '#f0fdf4', color: '#15803d', fontWeight: 600 }}>Pay</span>}
                                {perms.can_manage_advances && <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 4, background: '#eff6ff', color: '#1d4ed8' }}>Advances</span>}
                                {perms.can_view_analytics && <span style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 4, background: '#faf5ff', color: '#7e22ce' }}>Analytics</span>}
                              </>
                            )}
                          </div>
                        </td>
                        <td style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                          {m.manager_id ? (
                            nameOf(members.find(x => x.id === m.manager_id) || {})
                          ) : '—'}
                        </td>
                        <td>
                          <span className={`badge ${m.is_active !== false ? 'badge-success' : 'badge-danger'}`}>
                            {m.is_active !== false ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td style={{ paddingRight: 20, whiteSpace: 'nowrap', textAlign: 'right' }}>
                          {!isSelf && (
                            <>
                              <button
                                className="btn btn-primary btn-sm"
                                style={{ marginRight: 6, gap: 4, fontSize: 12 }}
                                title="Sign in as Employee and open their Profile"
                                onClick={() => handleLoginAsEmployee(m)}
                                disabled={switchingId === m.id}
                              >
                                {switchingId === m.id ? (
                                  <div className="spinner" style={{ width: 11, height: 11 }} />
                                ) : (
                                  <LogIn size={13} />
                                )}
                                <span>Profile Link</span>
                              </button>
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ marginRight: 6, padding: '5px 7px' }}
                                title="Copy 1-Click Employee Login Link"
                                onClick={() => handleCopyEmployeeLink(m)}
                              >
                                {copiedId === 'emp_link_' + m.id ? <Check size={13} color="#10B981" /> : <LinkIcon size={13} />}
                              </button>
                            </>
                          )}
                          <button
                            className="btn btn-secondary btn-sm"
                            style={{ marginRight: 6, gap: 4, fontSize: 12 }}
                            title="Edit Permissions & Details"
                            onClick={() => setEditingMember({ ...m, permissions: { ...DEFAULT_ROLE_PERMISSIONS[m.role], ...(m.permissions || {}) } })}
                          >
                            <Edit3 size={13} /> Edit
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ marginRight: 6, padding: '5px 8px' }}
                            title="Reset User Password"
                            onClick={() => { setResetPwMember(m); setNewPasswordVal('Pass@' + Math.floor(1000 + Math.random() * 9000)) }}
                          >
                            <KeyRound size={13} />
                          </button>
                          {!isSelf && (
                            <button
                              className="btn btn-ghost btn-sm"
                              title="Remove Member"
                              onClick={() => removeMember(m)}
                              disabled={busy === m.id}
                              style={{ color: 'var(--danger)' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* CSV Import */}
        <div style={{ marginTop: 24, maxWidth: 480 }}>
          <CsvImport onDone={load} />
        </div>

        {/* ── MODAL: CREATE USER DIRECTLY ── */}
        {showCreateModal && (
          <div className="pdf-modal-backdrop" onClick={() => setShowCreateModal(false)}>
            <div
              className="card"
              style={{ width: '100%', maxWidth: 640, margin: 'auto', maxHeight: '92vh', overflowY: 'auto', padding: '20px 18px' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <div>
                  <h2 style={{ fontSize: 18, fontWeight: 700 }}>Create User Account Directly</h2>
                  <p className="text-muted text-sm">
                    Directly creates an active account without requiring email invite links.
                  </p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => setShowCreateModal(false)}>✕</button>
              </div>

              <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Full Name *</label>
                    <input
                      className="form-input"
                      required
                      placeholder="e.g. Tanvir Ahmed"
                      value={newUser.name}
                      onChange={e => setNewUser({ ...newUser, name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Staff / Employee ID</label>
                    <input
                      className="form-input"
                      placeholder="e.g. EMP-104"
                      value={newUser.staffId}
                      onChange={e => setNewUser({ ...newUser, staffId: e.target.value })}
                    />
                  </div>
                </div>

                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Work Email *</label>
                    <input
                      className="form-input"
                      type="email"
                      required
                      placeholder="tanvir@company.com"
                      value={newUser.email}
                      onChange={e => setNewUser({ ...newUser, email: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Initial Password *</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="form-input"
                        type="text"
                        required
                        minLength={6}
                        placeholder="e.g. Pass@1234"
                        value={newUser.password}
                        onChange={e => setNewUser({ ...newUser, password: e.target.value })}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setNewUser(u => ({ ...u, password: 'Pass@' + Math.floor(1000 + Math.random() * 9000) }))}
                      >
                        Generate
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Designation</label>
                    <input
                      className="form-input"
                      placeholder="e.g. Senior Executive, Sales"
                      value={newUser.designation}
                      onChange={e => setNewUser({ ...newUser, designation: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Department</label>
                    <input
                      className="form-input"
                      placeholder="e.g. Field Operations"
                      value={newUser.department}
                      onChange={e => setNewUser({ ...newUser, department: e.target.value })}
                    />
                  </div>
                </div>

                {/* Bangladesh Mobile & MFS Payment */}
                <div className="rg-3" style={{ gap: 10, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8 }}>
                  <div className="form-group">
                    <label className="form-label">Mobile Number</label>
                    <input
                      className="form-input"
                      placeholder="017xxxxxxxx"
                      value={newUser.phone}
                      onChange={e => setNewUser({ ...newUser, phone: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Disbursement Method</label>
                    <select
                      className="form-select"
                      value={newUser.mfsProvider}
                      onChange={e => setNewUser({ ...newUser, mfsProvider: e.target.value })}
                    >
                      {Object.entries(BD_PAYMENT_METHODS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Account / MFS Number</label>
                    <input
                      className="form-input"
                      placeholder="bKash / Nagad / Bank A/C"
                      value={newUser.mfsNumber}
                      onChange={e => setNewUser({ ...newUser, mfsNumber: e.target.value })}
                    />
                  </div>
                </div>

                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Role Preset</label>
                    <select
                      className="form-select"
                      value={newUser.role}
                      onChange={e => handleRoleChange(e.target.value)}
                    >
                      {ROLES.map(r => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Reports To (Line Manager)</label>
                    <select
                      className="form-select"
                      value={newUser.managerId}
                      onChange={e => setNewUser({ ...newUser, managerId: e.target.value })}
                    >
                      <option value="">— None —</option>
                      {managers.map(x => (
                        <option key={x.id} value={x.id}>{nameOf(x)}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Granular Permission Checkboxes */}
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
                    Custom Permissions Checkboxes
                  </div>
                  <div className="text-muted" style={{ fontSize: 12, marginBottom: 10 }}>
                    {newUser.role === 'admin'
                      ? 'Company Admins manage the workspace and cannot create personal bills.'
                      : 'Customize what actions this user can perform in the workspace:'}
                  </div>

                  <div className="rg-2" style={{ gap: '8px 16px' }}>
                    {PERMISSION_KEYS.map(p => {
                      const isAdminRole = newUser.role === 'admin'
                      const isCreateBill = p.key === 'can_create_bill'
                      const isChecked = isAdminRole && isCreateBill ? false : !!newUser.permissions[p.key]

                      return (
                        <label
                          key={p.key}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 8,
                            padding: '6px 8px',
                            borderRadius: 6,
                            background: isChecked ? 'var(--primary-50)' : 'transparent',
                            cursor: (isAdminRole && isCreateBill) ? 'not-allowed' : 'pointer'
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isAdminRole && isCreateBill}
                            onChange={() => togglePermission(p.key)}
                            style={{ marginTop: 3 }}
                          />
                          <div>
                            <div style={{ fontWeight: 500, fontSize: 12.5 }}>{p.label}</div>
                            <div className="text-muted" style={{ fontSize: 11 }}>{p.desc}</div>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={busy === 'create'}>
                    {busy === 'create' ? <div className="spinner" /> : 'Create Account Now'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── MODAL: EDIT MEMBER PERMISSIONS ── */}
        {editingMember && (
          <div className="pdf-modal-backdrop" onClick={() => setEditingMember(null)}>
            <div
              className="card"
              style={{ width: '100%', maxWidth: 600, margin: 'auto', maxHeight: '90vh', overflowY: 'auto', padding: '20px 18px' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <div>
                  <h2 style={{ fontSize: 18, fontWeight: 700 }}>Edit Access & Permissions</h2>
                  <p className="text-muted text-sm">{nameOf(editingMember)} ({editingMember.email})</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => setEditingMember(null)}>✕</button>
              </div>

              <form onSubmit={handleSaveMemberPermissions} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Role</label>
                    <select
                      className="form-select"
                      value={editingMember.role}
                      onChange={e => {
                        const newR = e.target.value
                        setEditingMember(m => ({
                          ...m,
                          role: newR,
                          permissions: {
                            ...m.permissions,
                            can_create_bill: newR === 'admin' ? false : (m.permissions.can_create_bill ?? true)
                          }
                        }))
                      }}
                    >
                      {ROLES.map(r => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Reports To</label>
                    <select
                      className="form-select"
                      value={editingMember.manager_id || ''}
                      onChange={e => setEditingMember(m => ({ ...m, manager_id: e.target.value || null }))}
                    >
                      <option value="">— None —</option>
                      {managers.filter(x => x.id !== editingMember.id).map(x => (
                        <option key={x.id} value={x.id}>{nameOf(x)}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="rg-2" style={{ gap: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Designation</label>
                    <input
                      className="form-input"
                      value={editingMember.designation || ''}
                      onChange={e => setEditingMember(m => ({ ...m, designation: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Department</label>
                    <input
                      className="form-input"
                      value={editingMember.department || ''}
                      onChange={e => setEditingMember(m => ({ ...m, department: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="rg-3" style={{ gap: 10, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8 }}>
                  <div className="form-group">
                    <label className="form-label">Mobile</label>
                    <input
                      className="form-input"
                      value={editingMember.phone || ''}
                      onChange={e => setEditingMember(m => ({ ...m, phone: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Payment Method</label>
                    <select
                      className="form-select"
                      value={editingMember.mfs_provider || 'cash'}
                      onChange={e => setEditingMember(m => ({ ...m, mfs_provider: e.target.value }))}
                    >
                      {Object.entries(BD_PAYMENT_METHODS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">MFS / Account No.</label>
                    <input
                      className="form-input"
                      value={editingMember.mfs_number || ''}
                      onChange={e => setEditingMember(m => ({ ...m, mfs_number: e.target.value }))}
                    />
                  </div>
                </div>

                {/* Checkboxes */}
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Permissions</div>
                  <div className="rg-2" style={{ gap: 8 }}>
                    {PERMISSION_KEYS.map(p => {
                      const isAdminRole = editingMember.role === 'admin'
                      const isCreateBill = p.key === 'can_create_bill'
                      const isChecked = isAdminRole && isCreateBill ? false : !!editingMember.permissions?.[p.key]

                      return (
                        <label
                          key={p.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            padding: '6px 8px',
                            borderRadius: 6,
                            background: isChecked ? 'var(--primary-50)' : 'transparent',
                            cursor: (isAdminRole && isCreateBill) ? 'not-allowed' : 'pointer'
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isAdminRole && isCreateBill}
                            onChange={() => setEditingMember(m => ({
                              ...m,
                              permissions: {
                                ...m.permissions,
                                [p.key]: !m.permissions?.[p.key]
                              }
                            }))}
                          />
                          <span style={{ fontSize: 12.5, fontWeight: 500 }}>{p.label}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={editingMember.is_active !== false}
                      onChange={e => setEditingMember(m => ({ ...m, is_active: e.target.checked }))}
                    />
                    <span>Account Active</span>
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-secondary" onClick={() => setEditingMember(null)}>
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={busy === editingMember.id}>
                      {busy === editingMember.id ? <div className="spinner" /> : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── MODAL: RESET PASSWORD ── */}
        {resetPwMember && (
          <div className="pdf-modal-backdrop" onClick={() => setResetPwMember(null)}>
            <div
              className="card"
              style={{ width: '100%', maxWidth: 420, margin: 'auto', padding: 24 }}
              onClick={e => e.stopPropagation()}
            >
              <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Reset Password</h2>
              <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
                Set a new password for {nameOf(resetPwMember)} ({resetPwMember.email}).
              </p>

              <form onSubmit={handleResetPassword}>
                <div className="form-group" style={{ marginBottom: 14 }}>
                  <label className="form-label">New Password *</label>
                  <input
                    className="form-input"
                    required
                    minLength={6}
                    value={newPasswordVal}
                    onChange={e => setNewPasswordVal(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setResetPwMember(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={busy === 'pw_' + resetPwMember.id}>
                    {busy === 'pw_' + resetPwMember.id ? <div className="spinner" /> : 'Set Password'}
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
