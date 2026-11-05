import { useState, useEffect } from 'react'
import { t } from '../i18n'
import LangToggle from './LangToggle'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import {
  Mail, Lock, Eye, EyeOff, ArrowRight, Route,
  Calculator, FileDown, ShieldCheck, Building2
} from 'lucide-react'

export default function Login() {
  const { signIn, loginWithToken } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const companySlug = params.get('company')
  const loginToken = params.get('token')
  const redirectParam = params.get('redirect')

  const [companyInfo, setCompanyInfo] = useState(null)
  const [companyLoading, setCompanyLoading] = useState(!!companySlug)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tokenAuthenticating, setTokenAuthenticating] = useState(!!loginToken)

  useEffect(() => {
    if (!companySlug) return
    supabase.rpc('get_org_public_info', { p_slug: companySlug }).then(({ data, error: err }) => {
      setCompanyLoading(false)
      if (!err && data) {
        setCompanyInfo(data)
      }
    })
  }, [companySlug])

  useEffect(() => {
    if (!loginToken) return
    let active = true

    const doTokenLogin = async () => {
      setTokenAuthenticating(true)
      setError('')
      try {
        const res = await loginWithToken(loginToken, redirectParam)
        if (active && res?.redirectTo) {
          navigate(res.redirectTo)
        }
      } catch (err) {
        if (active) {
          setError(err.message || 'Failed to authenticate via login link')
          setTokenAuthenticating(false)
        }
      }
    }

    doTokenLogin()
    return () => { active = false }
  }, [loginToken, redirectParam])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    const { error: err } = await signIn(email, password)

    if (err) {
      setError(err.message)
    } else {
      navigate('/dashboard')
    }
    setLoading(false)
  }

  return (
    <div className="auth">
      <div className="auth-left" style={{ position: 'relative' }}>
        <LangToggle style={{ position: 'absolute', top: 20, right: 24 }} />
        
        {/* Brand or Tenant Brand Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {companyInfo?.logo_url ? (
            <img src={companyInfo.logo_url} alt={companyInfo.name} style={{ height: 32, maxWidth: 100, objectFit: 'contain' }} />
          ) : (
            <div className="nav-logo" style={{ width: 32, height: 32 }}>
              {companyInfo?.name ? companyInfo.name.slice(0, 1).toUpperCase() : 'B'}
            </div>
          )}
          <span style={{ fontWeight: 600, fontSize: 16, letterSpacing: '-0.01em' }}>
            {companyInfo?.name || 'BillFlow'}
          </span>
        </div>

        <motion.div
          className="auth-form"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
        >
          {companyInfo ? (
            <div style={{ marginBottom: 8, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999, background: 'var(--primary-50)', color: 'var(--primary)', fontSize: 12, fontWeight: 600 }}>
              <Building2 size={13} /> {companyInfo.name} Workspace
            </div>
          ) : null}

          <h1 className="auth-title">
            {companyInfo ? `Sign in to ${companyInfo.name}` : 'Welcome back'}
          </h1>
          <p className="auth-sub">
            Sign in with the email and password provided by your company administrator.
          </p>

          <div style={{ marginTop: 24 }}>
            <AnimatePresence initial={false}>
              {error && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginBottom: 16 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  className="alert alert-error"
                >
                  {error}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {tokenAuthenticating ? (
            <div style={{ textAlign: 'center', padding: '36px 16px', background: 'var(--surface-sunken)', borderRadius: 12, border: '1px solid var(--border)' }}>
              <div className="spinner" style={{ width: 30, height: 30, margin: '0 auto 16px' }} />
              <div style={{ fontWeight: 600, fontSize: 15 }}>Authenticating via Login Link...</div>
              <p className="text-muted text-sm" style={{ marginTop: 6 }}>
                Verifying secure credentials and loading workspace.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="form-group">
                <label className="form-label">{t('Work email')}</label>
                <div style={{ position: 'relative' }}>
                  <Mail size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                  <input
                    type="email"
                    className="form-input"
                    style={{ paddingLeft: 36, paddingTop: 10, paddingBottom: 10 }}
                    placeholder="you@company.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">{t('Password')}</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                  <input
                    type={showPw ? 'text' : 'password'}
                    className="form-input"
                    style={{ paddingLeft: 36, paddingRight: 40, paddingTop: 10, paddingBottom: 10 }}
                    placeholder="••••••••"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(s => !s)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', padding: 0 }}
                  >
                    {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button type="submit" className="btn btn-primary btn-lg w-full" style={{ justifyContent: 'center', marginTop: 8 }} disabled={loading}>
                {loading
                  ? <div className="spinner" />
                  : <>Sign in <ArrowRight size={15} /></>
                }
              </button>
            </form>
          )}

          <div style={{ marginTop: 24, padding: 12, background: 'var(--surface-sunken)', borderRadius: 8, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
            Need access or forgot your password? Please contact your company's administrator to create your account or reset credentials.
          </div>
        </motion.div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          © {new Date().getFullYear()} {companyInfo?.name || 'BillFlow'} · Bangladesh TA/DA Travel Allowance System
        </div>
      </div>

      <div className="auth-right">
        <span className="auth-pill">TA/DA claims · BDT</span>
        <h2 className="auth-hero">Travel allowance claims, without the paperwork.</h2>
        <p className="auth-hero-sub">Log your trips, meals and extra costs, export a print-ready PDF, and track every claim from pending to paid.</p>
        <div style={{ marginTop: 32 }}>
          {[
            [Route, '1-Tap Transport & Route', 'Instant Rickshaw, CNG, Metro Rail, Bus, Pathao fare logging.'],
            [Calculator, 'Automatic BD Math', 'Trip, meals, extras and advance — due amount calculated in BDT.'],
            [FileDown, 'Branded PDF Vouchers', 'Formatted official company claim voucher with signature blocks.'],
            [ShieldCheck, 'Approval & Payment', 'Multi-level approval workflow with bKash/Nagad/Bank disbursement.'],
          ].map(([Icon, titleText, descText]) => (
            <div className="auth-feature" key={titleText}>
              <div className="auth-feature-ic"><Icon size={15} /></div>
              <div><div style={{ fontWeight: 600 }}>{titleText}</div><div style={{ color: 'rgba(255,255,255,.7)', fontSize: 13 }}>{descText}</div></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
