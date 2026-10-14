import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { UserPlus, Copy, Check, Trash2, Save, AlertCircle } from 'lucide-react'
import { ROLE_LABELS } from '../utils/roles'
import CsvImport from './CsvImport'

const ROLES = ['user', 'manager', 'finance', 'admin']

export default function Team() {
  const { user, org } = useAuth()
  const [members, setMembers] = useState([])
  const [invites, setInvites] = useState([])
  const [drafts, setDrafts] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [inv, setInv] = useState({ email: '', role: 'user', manager: '', grade: '' })
  const [lastLink, setLastLink] = useState('')
  const [copied, setCopied] = useState(false)

  const load = async () => {
    setLoading(true); setError('')
    const [m, i] = await Promise.all([
      supabase.from('profiles').select('*').eq('org_id', org.id).order('employee_name'),
      supabase.from('org_invites').select('*').eq('org_id', org.id).is('accepted_at', null).order('created_at', { ascending: false }),
    ])
    if (m.error || i.error) setError((m.error || i.error).message)
    setMembers(m.data || [])
    setInvites(i.data || [])
    setDrafts({})
    setLoading(false)
  }
  useEffect(() => { if (org) load() }, [org?.id])

  const draft = (m) => ({ role: m.role, manager_id: m.manager_id || '', grade: m.grade || '', ...drafts[m.id] })
  const setDraft = (id, k, v) => setDrafts(d => ({ ...d, [id]: { ...d[id], [k]: v } }))
  const nameOf = (m) => m.employee_name || m.email

  const saveMember = async (m) => {
    const d = draft(m)
    setBusy(m.id); setError(''); setNotice('')
    const { error: err } = await supabase.rpc('update_member', { p_user: m.id, p_role: d.role, p_manager: d.manager_id || null, p_grade: d.grade })
    setBusy('')
    if (err) setError(err.message); else { setNotice(`Saved ${nameOf(m)}`); load() }
  }

  const removeMember = async (m) => {
    if (!window.confirm(`Remove ${nameOf(m)} from ${org.name}? Their existing claims stay with the organization.`)) return
    setBusy(m.id)
    const { error: err } = await supabase.rpc('remove_member', { p_user: m.id })
    setBusy('')
    if (err) setError(err.message); else load()
  }

  const sendInvite = async (e) => {
    e.preventDefault()
    setBusy('invite'); setError(''); setLastLink('')
    const { data, error: err } = await supabase.rpc('invite_member', { p_email: inv.email, p_role: inv.role, p_manager: inv.manager || null, p_grade: inv.grade })
    setBusy('')
    if (err) { setError(err.message); return }
    setLastLink(`${window.location.origin}/onboarding?invite=${data}`)
    setInv({ email: '', role: 'user', manager: '', grade: '' })
    load()
  }

  const revoke = async (id) => {
    const { error: err } = await supabase.from('org_invites').delete().eq('id', id)
    if (err) setError(err.message); else load()
  }

  const copy = async () => { try { await navigator.clipboard.writeText(lastLink); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard blocked */ } }
  const managers = members.filter(m => ['manager', 'finance', 'admin'].includes(m.role))

  return (
    <div className="page"><div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Team')}</h1>
          <p className="page-sub">{org?.name} · {members.length} member{members.length === 1 ? '' : 's'} · roles, reporting lines and grades</p>
        </div>
      </div>
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}><AlertCircle size={15} />{error}</div>}
      {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 320px', gap: 20 }} className="split">
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-head"><div className="card-title">{t('Members')}</div></div>
          {loading ? <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><div className="spinner" /></div> : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th style={{ paddingLeft: 20 }}>{t('Member')}</th><th>{t('Role')}</th><th>{t('Reports to')}</th><th>{t('Grade')}</th><th style={{ paddingRight: 20 }} /></tr></thead>
                <tbody>
                  {members.map(m => {
                    const d = draft(m); const dirty = !!drafts[m.id]
                    return (
                      <tr key={m.id}>
                        <td style={{ paddingLeft: 20, whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 500 }}>{nameOf(m)}{m.id === user.id && <span className="text-muted"> (you)</span>}</div>
                          <div className="text-muted" style={{ fontSize: 12 }}>{m.email}{m.department ? ` · ${m.department}` : ''}</div>
                        </td>
                        <td><select className="form-select" style={{ padding: '6px 30px 6px 10px', width: 112 }} value={d.role} onChange={e => setDraft(m.id, 'role', e.target.value)}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select></td>
                        <td><select className="form-select" style={{ padding: '6px 30px 6px 10px', width: 150 }} value={d.manager_id} onChange={e => setDraft(m.id, 'manager_id', e.target.value)}>
                          <option value="">— None —</option>
                          {managers.filter(x => x.id !== m.id).map(x => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
                        </select></td>
                        <td><input className="form-input" style={{ padding: '6px 10px', width: 64 }} value={d.grade} placeholder="E-3" onChange={e => setDraft(m.id, 'grade', e.target.value)} /></td>
                        <td style={{ paddingRight: 20, whiteSpace: 'nowrap', textAlign: 'right' }}>
                          <button className="btn btn-primary btn-sm" disabled={!dirty || busy === m.id} onClick={() => saveMember(m)}><Save size={13} /></button>
                          {m.id !== user.id && <button className="btn btn-ghost btn-sm" title="Remove from organization" onClick={() => removeMember(m)} disabled={busy === m.id}><Trash2 size={13} /></button>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form className="card" style={{ padding: 20 }} onSubmit={sendInvite}>
            <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><UserPlus size={16} color="var(--primary)" />{t('Invite a member')}</div>
            <div className="form-group" style={{ marginTop: 14 }}><label className="form-label">{t('Work email')}</label>
              <input className="form-input" type="email" required value={inv.email} onChange={e => setInv({ ...inv, email: e.target.value })} placeholder="name@company.com" /></div>
            <div className="grid-2" style={{ marginTop: 12, gap: 10 }}>
              <div className="form-group"><label className="form-label">{t('Role')}</label>
                <select className="form-select" value={inv.role} onChange={e => setInv({ ...inv, role: e.target.value })}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select></div>
              <div className="form-group"><label className="form-label">{t('Grade')}</label>
                <input className="form-input" value={inv.grade} onChange={e => setInv({ ...inv, grade: e.target.value })} placeholder="E-3" /></div>
            </div>
            <div className="form-group" style={{ marginTop: 12 }}><label className="form-label">{t('Reports to')}</label>
              <select className="form-select" value={inv.manager} onChange={e => setInv({ ...inv, manager: e.target.value })}>
                <option value="">— None —</option>{managers.map(x => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}</select></div>
            <button className="btn btn-primary w-full" style={{ marginTop: 16, justifyContent: 'center' }} disabled={busy === 'invite'}>
              {busy === 'invite' ? <div className="spinner" /> : 'Create invite link'}</button>
            {lastLink && (
              <div className="alert alert-success" style={{ marginTop: 12, flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div>Invite created. An email is queued for them (if email is configured); you can also send this link yourself:</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="form-input" readOnly value={lastLink} style={{ fontSize: 12, padding: '6px 8px' }} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={copy}>{copied ? <Check size={13} /> : <Copy size={13} />}</button>
                </div>
              </div>
            )}
          </form>

          <CsvImport onDone={load} />

          <div className="card" style={{ padding: 20 }}>
            <div className="card-title">{t('Pending invites')}</div>
            {invites.length === 0 ? <p className="text-muted" style={{ marginTop: 8 }}>No pending invites.</p> : (
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {invites.map(i => (
                  <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.email}</div>
                      <div className="text-muted" style={{ fontSize: 12 }}>{ROLE_LABELS[i.role]} · expires {new Date(i.expires_at).toLocaleDateString('en-GB')}</div>
                    </div>
                    <button className="btn btn-ghost btn-sm" title="Revoke" onClick={() => revoke(i.id)}><Trash2 size={13} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div></div>
  )
}
