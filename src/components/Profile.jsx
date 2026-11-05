import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { User, Check, AlertCircle, Lock, Eye, EyeOff, Wallet, Smartphone } from 'lucide-react'
import { BD_PAYMENT_METHODS } from '../utils/roles'

export default function Profile() {
  const { user, profile, refreshProfile } = useAuth()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [form, setForm] = useState({
    employeeName: '',
    employeeId: '',
    designation: '',
    department: '',
    phone: '',
    mfsProvider: 'bkash',
    mfsNumber: '',
  })

  // Password change states
  const [pwSaving, setPwSaving] = useState(false)
  const [pwError, setPwError] = useState('')
  const [pwSuccess, setPwSuccess] = useState('')
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  })
  const [showCurrentPw, setShowCurrentPw] = useState(false)
  const [showNewPw, setShowNewPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)

  // Load existing profile from public.profiles
  useEffect(() => {
    if (profile) {
      setForm({
        employeeName: profile.employee_name || user?.user_metadata?.employee_name || '',
        employeeId:   profile.employee_id   || user?.user_metadata?.employee_id   || '',
        designation:  profile.designation   || user?.user_metadata?.designation  || '',
        department:   profile.department    || user?.user_metadata?.department   || '',
        phone:        profile.phone         || '',
        mfsProvider:  profile.mfs_provider  || 'bkash',
        mfsNumber:    profile.mfs_number    || '',
      })
    } else if (user?.user_metadata) {
      setForm({
        employeeName: user.user_metadata.employee_name || '',
        employeeId:   user.user_metadata.employee_id   || '',
        designation:  user.user_metadata.designation  || '',
        department:   user.user_metadata.department   || '',
        phone:        '',
        mfsProvider:  'bkash',
        mfsNumber:    '',
      })
    }
  }, [profile, user])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    setSuccess('')

    try {
      // 1. Save to public.profiles table
      const { error: dbErr } = await supabase
        .from('profiles')
        .upsert({
          id: user.id,
          email: user.email,
          employee_name: form.employeeName,
          employee_id:   form.employeeId,
          designation:   form.designation,
          department:    form.department,
          phone:         form.phone,
          mfs_provider:  form.mfsProvider,
          mfs_number:    form.mfsNumber,
          updated_at:    new Date().toISOString(),
        })

      if (dbErr) throw dbErr

      // 2. Also sync to user_metadata as fallback
      await supabase.auth.updateUser({
        data: {
          employee_name: form.employeeName,
          employee_id:   form.employeeId,
          designation:   form.designation,
          department:    form.department,
        }
      })

      // 3. Refresh context profile
      if (refreshProfile) {
        await refreshProfile()
      }

      setSuccess('Profile updated successfully!')
      setTimeout(() => setSuccess(''), 3000)
    } catch (e) {
      setError(e.message || 'Failed to update profile.')
    } finally {
      setSaving(false)
    }
  }

  const handlePasswordChange = async (e) => {
    e.preventDefault()
    setPwSaving(true)
    setPwError('')
    setPwSuccess('')

    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setPwError('New passwords do not match.')
      setPwSaving(false)
      return
    }

    if (pwForm.newPassword.length < 6) {
      setPwError('Password must be at least 6 characters.')
      setPwSaving(false)
      return
    }

    try {
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: user?.email,
        password: pwForm.currentPassword,
      })
      if (verifyErr) {
        throw new Error('Incorrect current password.')
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: pwForm.newPassword,
      })
      if (updateErr) throw updateErr

      const { error: logoutErr } = await supabase.auth.signOut({ scope: 'others' })
      if (logoutErr) throw logoutErr

      setPwSuccess('Password updated successfully! Logged out of other devices.')
      setPwForm({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      })
      setTimeout(() => setPwSuccess(''), 3000)
    } catch (e) {
      setPwError(e.message || 'Failed to update password.')
    } finally {
      setPwSaving(false)
    }
  }

  const upd = (k, v) => setForm(f => ({ ...f, [k]: v }))

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 680 }}>
        
        <div style={{ marginBottom: 28 }}>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 600, letterSpacing: '-0.03em' }}>My Profile</h1>
          <p className="text-muted text-sm" style={{ marginTop: 4 }}>
            Manage your employee details, contact, and reimbursement payment method
          </p>
        </div>

        <motion.div className="glass" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ padding: 28 }}>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
            <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'rgba(99,102,241,0.1)', border: '1px solid rgba(99,102,241,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <User size={20} color="var(--primary)" />
            </div>
            <div>
              <div style={{ fontWeight: 600, fontSize: '1.1rem' }}>{form.employeeName || 'New Employee'}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{user?.email}</div>
            </div>
          </div>

          {error && (
            <div className="alert alert-error" style={{ marginBottom: 20 }}>
              <AlertCircle size={15} /> {error}
            </div>
          )}

          {success && (
            <div className="alert alert-success" style={{ marginBottom: 20 }}>
              <Check size={15} /> {success}
            </div>
          )}

          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="grid-2" style={{ gap: 14 }}>
              <div className="form-group">
                <label className="form-label">Full Name *</label>
                <input 
                  className="form-input" 
                  placeholder="e.g. Tanvir Ahmed"
                  value={form.employeeName} 
                  onChange={e => upd('employeeName', e.target.value)} 
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('Staff ID')}</label>
                <input 
                  className="form-input" 
                  placeholder="e.g. EMP-101"
                  value={form.employeeId} 
                  onChange={e => upd('employeeId', e.target.value)} 
                />
              </div>
            </div>

            <div className="grid-2" style={{ gap: 14 }}>
              <div className="form-group">
                <label className="form-label">{t('Designation')}</label>
                <input 
                  className="form-input" 
                  placeholder="e.g. Area Sales Manager"
                  value={form.designation} 
                  onChange={e => upd('designation', e.target.value)} 
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('Department')}</label>
                <input 
                  className="form-input" 
                  placeholder="e.g. Sales & Marketing"
                  value={form.department} 
                  onChange={e => upd('department', e.target.value)} 
                />
              </div>
            </div>

            {/* Bangladesh Contact & MFS Payment Disbursement */}
            <div style={{ background: 'var(--surface-sunken)', padding: 16, borderRadius: 8, marginTop: 4 }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Wallet size={15} color="var(--primary)" /> Reimbursement & Payment Info (Bangladesh)
              </div>
              <div className="rg-3" style={{ gap: 10 }}>
                <div className="form-group">
                  <label className="form-label">Mobile Number</label>
                  <input
                    className="form-input"
                    placeholder="017xxxxxxxx"
                    value={form.phone}
                    onChange={e => upd('phone', e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Disbursement Channel</label>
                  <select
                    className="form-select"
                    value={form.mfsProvider}
                    onChange={e => upd('mfsProvider', e.target.value)}
                  >
                    {Object.entries(BD_PAYMENT_METHODS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Account / MFS No.</label>
                  <input
                    className="form-input"
                    placeholder="bKash / Nagad / Bank A/C"
                    value={form.mfsNumber}
                    onChange={e => upd('mfsNumber', e.target.value)}
                  />
                </div>
              </div>
              <div className="text-muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                Finance will disburse your approved travel claims directly to this account.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={saving || !form.employeeName.trim()}>
                {saving ? <div className="spinner" /> : <Check size={15} />}
                {saving ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>

        </motion.div>

        {/* Change Password Card */}
        <motion.div className="glass" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} style={{ padding: 28, marginTop: 24 }}>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
            <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'rgba(99,102,241,0.1)', border: '1px solid rgba(99,102,241,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Lock size={20} color="var(--primary)" />
            </div>
            <div>
              <div style={{ fontWeight: 600, fontSize: '1.1rem' }}>Change Password</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Keep your account secure</div>
            </div>
          </div>

          {pwError && (
            <div className="alert alert-error" style={{ marginBottom: 20 }}>
              <AlertCircle size={15} /> {pwError}
            </div>
          )}

          {pwSuccess && (
            <div className="alert alert-success" style={{ marginBottom: 20 }}>
              <Check size={15} /> {pwSuccess}
            </div>
          )}

          <form onSubmit={handlePasswordChange}>
            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Current Password *</label>
              <div style={{ position: 'relative' }}>
                <input 
                  type={showCurrentPw ? 'text' : 'password'}
                  className="form-input" 
                  placeholder="••••••••"
                  value={pwForm.currentPassword} 
                  onChange={e => setPwForm(f => ({ ...f, currentPassword: e.target.value }))} 
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw(!showCurrentPw)}
                  style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                >
                  {showCurrentPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 20 }}>
              <div className="form-group">
                <label className="form-label">New Password *</label>
                <div style={{ position: 'relative' }}>
                  <input 
                    type={showNewPw ? 'text' : 'password'}
                    className="form-input" 
                    placeholder="Min 6 characters"
                    value={pwForm.newPassword} 
                    onChange={e => setPwForm(f => ({ ...f, newPassword: e.target.value }))} 
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw(!showNewPw)}
                    style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                  >
                    {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Confirm New Password *</label>
                <div style={{ position: 'relative' }}>
                  <input 
                    type={showConfirmPw ? 'text' : 'password'}
                    className="form-input" 
                    placeholder="Repeat new password"
                    value={pwForm.confirmPassword} 
                    onChange={e => setPwForm(f => ({ ...f, confirmPassword: e.target.value }))} 
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw(!showConfirmPw)}
                    style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                  >
                    {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button 
                type="submit" 
                className="btn btn-primary" 
                disabled={pwSaving || !pwForm.currentPassword || !pwForm.newPassword || !pwForm.confirmPassword}
              >
                {pwSaving ? <div className="spinner" /> : <Lock size={15} />}
                {pwSaving ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>

        </motion.div>

      </div>
    </div>
  )
}
