import { useState } from 'react'
import { t } from '../i18n'
import LangToggle from './LangToggle'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useAuth } from '../contexts/AuthContext'
import { Mail, Lock, Eye, EyeOff, ArrowRight, Route, Calculator, FileDown, ShieldCheck } from 'lucide-react'

export default function Login() {
  const { signIn, signUp } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    setSuccess('')

    const { error: err } = mode === 'login'
      ? await signIn(email, password)
      : await signUp(email, password)

    if (err) {
      setError(err.message)
    } else if (mode === 'signup') {
      setSuccess('Account created! Check your email to confirm, then sign in.')
      setMode('login')
    } else {
      navigate('/dashboard')
    }
    setLoading(false)
  }

  const switchMode = () => {
    setMode(m => m === 'login' ? 'signup' : 'login')
    setError('')
    setSuccess('')
  }

  return (
    <div className="auth">
      <div className="auth-left" style={{ position: 'relative' }}>
        <LangToggle style={{ position: 'absolute', top: 20, right: 24 }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="nav-logo" style={{ width: 32, height: 32 }}>B</div>
          <span style={{ fontWeight: 600, fontSize: 16, letterSpacing: '-0.01em' }}>BillFlow</span>
        </div>

        <motion.div
          className="auth-form"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
        >
          <h1 className="auth-title">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
          <p className="auth-sub">
            {mode === 'login' ? 'Sign in to manage travel allowance claims.' : 'Start submitting TA/DA claims in minutes.'}
          </p>

          <div style={{ marginTop: 28 }}>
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
              {success && (
                <motion.div
                  key="success"
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginBottom: 16 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  className="alert alert-success"
                >
                  {success}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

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
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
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
                : <>{mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={15} /></>
              }
            </button>
          </form>

          <p style={{ marginTop: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
            {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
            <button onClick={switchMode} style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', fontWeight: 500, fontSize: 'inherit', fontFamily: 'inherit' }}>
              {mode === 'login' ? 'Sign up' : 'Sign in'}
            </button>
          </p>
        </motion.div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>© {new Date().getFullYear()} BillFlow · Travel Allowance System</div>
      </div>

      <div className="auth-right">
        <span className="auth-pill">TA/DA claims · BDT</span>
        <h2 className="auth-hero">Travel allowance claims, without the paperwork.</h2>
        <p className="auth-hero-sub">Log your trips, meals and extra costs, export a print-ready PDF, and track every claim from pending to paid.</p>
        <div style={{ marginTop: 32 }}>
          {[
            [Route, 'Itinerary builder', 'Add each leg with date, route, transport and fare.'],
            [Calculator, 'Automatic totals', 'Trip, meals, extras and advance — due amount calculated for you.'],
            [FileDown, 'PDF export', 'Generate a formatted claim document in one click.'],
            [ShieldCheck, 'Admin review', 'Admins approve, mark paid, edit with full history.'],
          ].map(([Icon, t, d]) => (
            <div className="auth-feature" key={t}>
              <div className="auth-feature-ic"><Icon size={15} /></div>
              <div><div style={{ fontWeight: 600 }}>{t}</div><div style={{ color: 'rgba(255,255,255,.7)', fontSize: 13 }}>{d}</div></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
