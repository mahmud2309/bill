import { useState } from 'react'
import { t } from '../i18n'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { Building2, Mail, ArrowRight, LogOut } from 'lucide-react'

export default function Onboarding() {
  const { user, refreshProfile, signOut, hasOrg } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [invite, setInvite] = useState(params.get('invite') || '')
  const [orgName, setOrgName] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  if (hasOrg) return <Navigate to="/dashboard" replace />

  const run = async (kind, fn) => {
    setBusy(kind); setError('')
    const { error: err } = await fn()
    if (err) { setError(err.message); setBusy(''); return }
    await refreshProfile()
    navigate('/dashboard', { replace: true })
  }

  const createOrg = (e) => { e.preventDefault(); run('create', () => supabase.rpc('create_organization', { p_name: orgName })) }
  const acceptInvite = (e) => {
    e.preventDefault()
    const token = invite.includes('invite=') ? new URL(invite, window.location.origin).searchParams.get('invite') : invite.trim()
    run('invite', () => supabase.rpc('accept_invite', { p_token: token }))
  }

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ width: '100%', maxWidth: 880 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 28 }}>
          <div className="nav-logo" style={{ width: 32, height: 32 }}>B</div>
          <span style={{ fontWeight: 600, fontSize: 16 }}>BillFlow</span>
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={signOut}><LogOut size={14} /> {t('Sign out')}</button>
        </div>
        <h1 className="page-title">Set up your workspace</h1>
        <p className="page-sub">Signed in as {user?.email}. Join your company with an invite, or create a new organization.</p>
        {error && <div className="alert alert-error" style={{ marginTop: 16 }}>{error}</div>}

        <div className="grid-2" style={{ marginTop: 24 }}>
          <form className="card" style={{ padding: 24 }} onSubmit={acceptInvite}>
            <div className="icon-tile"><Mail size={18} /></div>
            <h2 style={{ fontWeight: 600, fontSize: 16, marginTop: 14 }}>I have an invite</h2>
            <p className="text-muted" style={{ marginTop: 4 }}>Paste the invite link or code your admin shared. It must match your email.</p>
            <div className="form-group" style={{ marginTop: 16 }}>
              <label className="form-label">Invite link or code</label>
              <input className="form-input" value={invite} onChange={e => setInvite(e.target.value)} placeholder="https://…/onboarding?invite=…" required />
            </div>
            <button className="btn btn-primary" style={{ marginTop: 16 }} disabled={!!busy}>
              {busy === 'invite' ? <div className="spinner" /> : <>Join organization <ArrowRight size={14} /></>}
            </button>
          </form>

          <form className="card" style={{ padding: 24 }} onSubmit={createOrg}>
            <div className="icon-tile"><Building2 size={18} /></div>
            <h2 style={{ fontWeight: 600, fontSize: 16, marginTop: 14 }}>Create a new organization</h2>
            <p className="text-muted" style={{ marginTop: 4 }}>You'll be its first admin and can invite managers, finance and employees.</p>
            <div className="form-group" style={{ marginTop: 16 }}>
              <label className="form-label">Company name</label>
              <input className="form-input" value={orgName} onChange={e => setOrgName(e.target.value)} placeholder="e.g. Meghna Agro Ltd." minLength={2} maxLength={120} required />
            </div>
            <button className="btn btn-secondary" style={{ marginTop: 16 }} disabled={!!busy}>
              {busy === 'create' ? <div className="spinner" /> : <>Create organization</>}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
