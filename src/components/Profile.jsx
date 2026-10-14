import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { motion } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { User, Check, AlertCircle, Lock, Eye, EyeOff } from 'lucide-react'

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

  // Load existing profile from public.profiles (or fallback to metadata)
  useEffect(() => {
    if (profile) {
      setForm({
        employeeName: profile.employee_name || user?.user_metadata?.employee_name || '',
        employeeId:   profile.employee_id   || user?.user_metadata?.employee_id   || '',
        designation:  profile.designation   || user?.user_metadata?.designation  || '',
        department:   profile.department    || user?.user_metadata?.department   || '',
      })
    } else if (user?.user_metadata) {
      setForm({
        employeeName: user.user_metadata.employee_name || '',
        employeeId:   user.user_metadata.employee_id   || '',
        designation:  user.user_metadata.designation  || '',
        department:   user.user_metadata.department   || '',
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
          updated_at:    new Date().toISOString(),
        })

      if (dbErr) throw dbErr

      // 2. Also sync to user_metadata as fallback
      await supabase.auth.updateUser({
        data: {
          employee_name: form.employeeName,
          employee_id:   form.employeeId,
          designation:  form.designation,
          department:   form.department,
        }
      })

      // 3. Refresh context profile
      if (refreshProfile) {
        await refreshProfile()
      }

      setSuccess('Profile updated successfully!')
      
      // Clear success message after 3 seconds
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
      // 1. Verify current password by logging in again
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: user?.email,
        password: pwForm.currentPassword,
      })
      if (verifyErr) {
        throw new Error('Incorrect current password.')
      }

      // 2. Update password
      const { error: updateErr } = await supabase.auth.updateUser({
        password: pwForm.newPassword,
      })
      if (updateErr) throw updateErr

      // 3. Log out other devices
      const { error: logoutErr } = await supabase.auth.signOut({ scope: 'others' })
      if (logoutErr) throw logoutErr

      setPwSuccess('Password updated successfully! Logged out of other devices.')
      setPwForm({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      })

      // Clear success message after 3 seconds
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
      <div className="container" style={{ maxWidth: 640 }}>
        
        <div style={{ marginBottom: 32 }}>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 600, letterSpacing: '-0.03em' }}>My Profile</h1>
          <p className="text-muted text-sm" style={{ marginTop: 4 }}>Manage your employee details for claims</p>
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

          <form onSubmit={handleSave}>
            <div className="grid-2" style={{ marginBottom: 16 }}>
              <div className="form-group">
                <label className="form-label">Full Name *</label>
                <input 
                  className="form-input" 
                  placeholder="H. M. Mahmud Hasan Rafi"
                  value={form.employeeName} 
                  onChange={e => upd('employeeName', e.target.value)} 
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('Staff ID')}</label>
                <input 
                  className="form-input" 
                  placeholder="N/A"
                  value={form.employeeId} 
                  onChange={e => upd('employeeId', e.target.value)} 
                />
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 24 }}>
              <div className="form-group">
                <label className="form-label">{t('Designation')}</label>
                <input 
                  className="form-input" 
                  placeholder="Tester"
                  value={form.designation} 
                  onChange={e => upd('designation', e.target.value)} 
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('Department')}</label>
                <input 
                  className="form-input" 
                  placeholder="QA"
                  value={form.department} 
                  onChange={e => upd('department', e.target.value)} 
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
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
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Update your password and log out of other devices</div>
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
                <Lock size={15} style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                <input
                  type={showCurrentPw ? 'text' : 'password'}
                  className="form-input"
                  style={{ paddingLeft: 38, paddingRight: 42 }}
                  placeholder="••••••••"
                  value={pwForm.currentPassword}
                  onChange={e => setPwForm(f => ({ ...f, currentPassword: e.target.value }))}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw(s => !s)}
                  style={{ position: 'absolute', right: 13, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', padding: 0 }}
                >
                  {showCurrentPw ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 24 }}>
              <div className="form-group">
                <label className="form-label">New Password *</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                  <input
                    type={showNewPw ? 'text' : 'password'}
                    className="form-input"
                    style={{ paddingLeft: 38, paddingRight: 42 }}
                    placeholder="••••••••"
                    value={pwForm.newPassword}
                    onChange={e => setPwForm(f => ({ ...f, newPassword: e.target.value }))}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw(s => !s)}
                    style={{ position: 'absolute', right: 13, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', padding: 0 }}
                  >
                    {showNewPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Confirm New Password *</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                  <input
                    type={showConfirmPw ? 'text' : 'password'}
                    className="form-input"
                    style={{ paddingLeft: 38, paddingRight: 42 }}
                    placeholder="••••••••"
                    value={pwForm.confirmPassword}
                    onChange={e => setPwForm(f => ({ ...f, confirmPassword: e.target.value }))}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw(s => !s)}
                    style={{ position: 'absolute', right: 13, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', padding: 0 }}
                  >
                    {showConfirmPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="submit" className="btn btn-primary" disabled={pwSaving || !pwForm.currentPassword.trim() || !pwForm.newPassword.trim() || !pwForm.confirmPassword.trim()}>
                {pwSaving ? <div className="spinner" /> : <Check size={15} />}
                {pwSaving ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>

        </motion.div>
      </div>
    </div>
  )
}
