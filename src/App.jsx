import { BrowserRouter as Router, Routes, Route, Navigate, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { t, getLang, setLang, onLangChange } from './i18n'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import AdminRoute from './components/AdminRoute'
import Login from './components/Login'
import Dashboard from './components/Dashboard'
import CreateClaim from './components/CreateClaim'
import ClaimHistory from './components/ClaimHistory'
import AdminDashboard from './components/AdminDashboard'
import Profile from './components/Profile'
import Onboarding from './components/Onboarding'
import Team from './components/Team'
import Policies from './components/Policies'
import Approvals from './components/Approvals'
import TravelRequests from './components/TravelRequests'
import Advances from './components/Advances'
import Settings from './components/Settings'
import Analytics from './components/Analytics'
import AuditLog from './components/AuditLog'
import SuperAdmin from './components/SuperAdmin'
import LangToggle from './components/LangToggle'
import InstallButton from './components/InstallButton'
import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { ROLE_LABELS } from './utils/roles'
import {
  LayoutDashboard, PlusCircle, History, LogOut, ShieldCheck,
  User, CheckSquare, Users, FileStack, Plane, Wallet,
  Settings as SettingsIcon, BarChart3, ScrollText, Globe, Menu, X, Database
} from 'lucide-react'

const TITLES = {
  '/dashboard': 'Dashboard',
  '/create': 'New claim',
  '/history': 'My claims',
  '/profile': 'Profile',
  '/admin': 'All claims',
  '/approvals': 'Approvals',
  '/team': 'Team & Permissions',
  '/policies': 'Policies',
  '/requests': 'Travel requests',
  '/advances': 'Cash advances',
  '/settings': 'Settings',
  '/analytics': 'Analytics',
  '/audit': 'Audit log',
  '/platform': 'Platform SaaS',
}

function NavLinksList({ onNavigate }) {
  const {
    isSuperAdmin, isAdmin, canCreateBill, canApprove, canDisburse,
    canManageAdvances, canViewAnalytics, canManagePolicies,
    enabledModules
  } = useAuth()
  const { pathname } = useLocation()
  const [queueCount, setQueueCount] = useState(0)

  useEffect(() => {
    if (!canApprove) return
    supabase.rpc('my_approval_queue').then(({ data, error }) => {
      if (!error) setQueueCount((data || []).length)
    })
  }, [canApprove, pathname])

  const link = ({ isActive }) => `sb-link${isActive ? ' active' : ''}`
  const handleClick = () => onNavigate?.()

  return (
    <>
      {isSuperAdmin && (
        <>
          <NavLink
            to="/platform"
            className={() => `sb-link${pathname === '/platform' && !window.location.search.includes('tab=backup') ? ' active' : ''}`}
            onClick={handleClick}
          >
            <Globe size={16} color="var(--primary)" />
            <span style={{ fontWeight: 600 }}>Platform SaaS</span>
          </NavLink>
          <NavLink
            to="/platform?tab=backup"
            className={() => `sb-link${pathname === '/platform' && window.location.search.includes('tab=backup') ? ' active' : ''}`}
            onClick={handleClick}
          >
            <Database size={16} color="#059669" />
            <span style={{ fontWeight: 600 }}>Data Backup</span>
          </NavLink>
        </>
      )}

      <NavLink to="/dashboard" className={link} onClick={handleClick}>
        <LayoutDashboard size={16} /><span>{t('Dashboard')}</span>
      </NavLink>

      {canCreateBill && (
        <>
          <NavLink to="/create" className={link} onClick={handleClick}>
            <PlusCircle size={16} /><span>{t('New claim')}</span>
          </NavLink>
          <NavLink to="/history" className={link} onClick={handleClick}>
            <History size={16} /><span>{t('My claims')}</span>
          </NavLink>
          {enabledModules?.travel_requests !== false && (
            <NavLink to="/requests" className={link} onClick={handleClick}>
              <Plane size={16} /><span>{t('Travel requests')}</span>
            </NavLink>
          )}
        </>
      )}

      {(enabledModules?.advances !== false || canManageAdvances) && (
        <NavLink to="/advances" className={link} onClick={handleClick}>
          <Wallet size={16} /><span>{t(canManageAdvances ? 'Cash advances' : 'My advances')}</span>
        </NavLink>
      )}

      {canApprove && (
        <NavLink to="/approvals" className={link} onClick={handleClick}>
          <CheckSquare size={16} />
          <span>{t('Approvals')}</span>
          {queueCount > 0 && <em className="sb-count" style={{ fontStyle: 'normal' }}>{queueCount}</em>}
        </NavLink>
      )}

      {canDisburse && (
        <NavLink to="/admin" className={link} onClick={handleClick}>
          <FileStack size={16} /><span>{t('All claims')}</span>
        </NavLink>
      )}

      {canViewAnalytics && (
        <NavLink to="/analytics" className={link} onClick={handleClick}>
          <BarChart3 size={16} /><span>{t('Analytics')}</span>
        </NavLink>
      )}

      {(isAdmin || canManagePolicies) && (
        <div className="sb-section">{t('Workspace')}</div>
      )}

      {isAdmin && (
        <NavLink to="/team" className={link} onClick={handleClick}>
          <Users size={16} /><span>{t('Team')}</span>
        </NavLink>
      )}

      {canManagePolicies && (
        <NavLink to="/policies" className={link} onClick={handleClick}>
          <ShieldCheck size={16} /><span>{t('Policies')}</span>
        </NavLink>
      )}

      {isAdmin && (
        <NavLink to="/settings" className={link} onClick={handleClick}>
          <SettingsIcon size={16} /><span>{t('Settings')}</span>
        </NavLink>
      )}

      {isAdmin && (
        <NavLink to="/audit" className={link} onClick={handleClick}>
          <ScrollText size={16} /><span>{t('Audit log')}</span>
        </NavLink>
      )}

      <div className="sb-section">{t('Account')}</div>
      <NavLink to="/profile" className={link} onClick={handleClick}>
        <User size={16} /><span>{t('Profile')}</span>
      </NavLink>
    </>
  )
}

function Sidebar() {
  const { user, profile, org, role, isSuperAdmin, signOut } = useAuth()
  const navigate = useNavigate()

  const handleLogout = async () => {
    await signOut()
    navigate('/login')
  }

  const name = profile?.employee_name || user?.email?.split('@')[0] || 'User'
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U'

  return (
    <aside className="sidebar">
      <NavLink to={isSuperAdmin ? "/platform" : "/dashboard"} className="sb-brand">
        <div className="nav-logo">B</div>
        <span className="sb-brand-name">BillFlow</span>
      </NavLink>

      {isSuperAdmin && !org ? (
        <div className="org-chip" style={{ background: '#f5f3ff', border: '1px solid #ddd6fe' }}>
          <div className="org-chip-logo" style={{ background: 'var(--primary)', color: '#fff' }}>⚡</div>
          <div style={{ minWidth: 0, lineHeight: 1.25 }}>
            <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--primary)' }}>
              BillFlow Platform
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Super Administrator
            </div>
          </div>
        </div>
      ) : org ? (
        <div className="org-chip">
          <div className="org-chip-logo">{org.name.slice(0, 1).toUpperCase()}</div>
          <div style={{ minWidth: 0, lineHeight: 1.25 }}>
            <div style={{ fontWeight: 500, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {org.name}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {ROLE_LABELS[role] || role}
            </div>
          </div>
        </div>
      ) : null}

      <nav className="sb-nav">
        <NavLinksList />
      </nav>

      <div className="sb-user">
        <div className="avatar">{initials}</div>
        <div className="sb-user-meta">
          <div className="sb-user-name">{name}</div>
          <div className="sb-user-sub">{profile?.designation || user?.email}</div>
        </div>
        <button onClick={handleLogout} className="btn btn-ghost btn-sm" title="Sign out" aria-label="Sign out">
          <LogOut size={15} />
        </button>
      </div>
    </aside>
  )
}

function MobileDrawer({ isOpen, onClose }) {
  const { user, profile, org, role, isSuperAdmin, signOut } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const handleLogout = async () => {
    onClose()
    await signOut()
    navigate('/login')
  }

  const name = profile?.employee_name || user?.email?.split('@')[0] || 'User'
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U'

  return (
    <>
      <div className="mobile-drawer-backdrop" onClick={onClose} />
      <aside className="mobile-drawer">
        <div className="mobile-drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="nav-logo">B</div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>BillFlow</div>
              {isSuperAdmin && !org ? (
                <div style={{ fontSize: 11, color: 'var(--primary)', fontWeight: 600 }}>
                  ⚡ Platform SuperAdmin
                </div>
              ) : org && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {org.name} · {ROLE_LABELS[role] || role}
                </div>
              )}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close menu" style={{ padding: 6 }}>
            <X size={18} />
          </button>
        </div>

        <nav className="mobile-drawer-body">
          <NavLinksList onNavigate={onClose} />
        </nav>

        <div className="mobile-drawer-footer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <LangToggle />
            <InstallButton />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <div className="avatar" style={{ width: 28, height: 28, fontSize: 11 }}>{initials}</div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{ROLE_LABELS[role] || role}</div>
              </div>
            </div>
            <button onClick={handleLogout} className="btn btn-secondary btn-sm" style={{ padding: '4px 8px', fontSize: 11.5, gap: 4 }}>
              <LogOut size={13} /> {t('Sign out')}
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}

function MobileBottomNav({ onOpenMenu }) {
  const { canCreateBill, canApprove } = useAuth()
  const { pathname } = useLocation()

  return (
    <nav className="mobile-bottom-nav">
      <NavLink to="/dashboard" className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}>
        <LayoutDashboard size={18} />
        <span>{t('Dashboard')}</span>
      </NavLink>

      {canCreateBill ? (
        <NavLink to="/create" className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}>
          <PlusCircle size={18} />
          <span>{t('New claim')}</span>
        </NavLink>
      ) : canApprove ? (
        <NavLink to="/approvals" className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}>
          <CheckSquare size={18} />
          <span>{t('Approvals')}</span>
        </NavLink>
      ) : (
        <NavLink to="/admin" className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}>
          <FileStack size={18} />
          <span>{t('All claims')}</span>
        </NavLink>
      )}

      {canCreateBill ? (
        <NavLink to="/history" className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}>
          <History size={18} />
          <span>{t('My claims')}</span>
        </NavLink>
      ) : (
        <NavLink to="/profile" className={({ isActive }) => `mobile-bottom-nav-item${isActive ? ' active' : ''}`}>
          <User size={18} />
          <span>{t('Profile')}</span>
        </NavLink>
      )}

      <button type="button" className="mobile-bottom-nav-item" onClick={onOpenMenu} aria-label="Open all navigation options">
        <Menu size={18} />
        <span>{t('Menu')}</span>
      </button>
    </nav>
  )
}

function AppLayout() {
  const { user, profile, hasOrg, isSuperAdmin, canCreateBill, switchStack, returnToPreviousAccount, role } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [drawerOpen, setDrawerOpen] = useState(false)

  // Close drawer whenever route changes
  useEffect(() => {
    setDrawerOpen(false)
  }, [pathname])

  const routes = (
    <Routes>
      <Route path="/login"      element={<Login />} />
      <Route path="/platform"   element={<ProtectedRoute requireSuperAdmin><SuperAdmin /></ProtectedRoute>} />
      <Route path="/dashboard"  element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
      <Route path="/create"     element={<ProtectedRoute requireCanCreateBill><CreateClaim /></ProtectedRoute>} />
      <Route path="/history"    element={<ProtectedRoute requireCanCreateBill><ClaimHistory /></ProtectedRoute>} />
      <Route path="/requests"   element={<ProtectedRoute requireCanCreateBill><TravelRequests /></ProtectedRoute>} />
      <Route path="/profile"    element={<ProtectedRoute><Profile /></ProtectedRoute>} />
      <Route path="/admin"      element={<AdminRoute><AdminDashboard /></AdminRoute>} />
      <Route path="/onboarding" element={<ProtectedRoute><Onboarding /></ProtectedRoute>} />
      <Route path="/approvals"  element={<ProtectedRoute><Approvals /></ProtectedRoute>} />
      <Route path="/team"       element={<ProtectedRoute roles={['admin']}><Team /></ProtectedRoute>} />
      <Route path="/policies"   element={<ProtectedRoute><Policies /></ProtectedRoute>} />
      <Route path="/advances"   element={<ProtectedRoute><Advances /></ProtectedRoute>} />
      <Route path="/settings"   element={<ProtectedRoute roles={['admin']}><Settings /></ProtectedRoute>} />
      <Route path="/analytics"  element={<ProtectedRoute><Analytics /></ProtectedRoute>} />
      <Route path="/audit"      element={<ProtectedRoute roles={['admin']}><AuditLog /></ProtectedRoute>} />
      <Route path="/"           element={<Navigate to={isSuperAdmin ? "/platform" : "/dashboard"} replace />} />
    </Routes>
  )

  if (!user || (!hasOrg && !isSuperAdmin) || pathname === '/login' || pathname === '/onboarding') {
    return routes
  }

  const name = profile?.employee_name || user?.email?.split('@')[0] || 'User'
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U'
  const currentSwitch = switchStack && switchStack.length > 0 ? switchStack[switchStack.length - 1] : null

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        {/* Top Session Switch Banner when switched via login link */}
        {currentSwitch && (
          <div style={{
            background: 'linear-gradient(90deg, #312e81 0%, #4338ca 100%)',
            color: '#ffffff',
            padding: '8px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            fontSize: 13,
            fontWeight: 500,
            boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
            zIndex: 120,
            position: 'sticky',
            top: 0
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: 'rgba(255,255,255,0.22)',
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: 10.5,
                fontWeight: 700,
                letterSpacing: '0.03em',
                textTransform: 'uppercase'
              }}>
                Login Link Active
              </span>
              <span>
                Viewing as <strong>{profile?.employee_name || user?.email}</strong> ({ROLE_LABELS[role] || role})
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await returnToPreviousAccount()
                if (res?.redirectTo) navigate(res.redirectTo)
              }}
              className="btn btn-sm"
              style={{
                background: '#ffffff',
                color: '#312e81',
                fontWeight: 600,
                border: 'none',
                padding: '4px 12px',
                fontSize: 12,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                borderRadius: 6
              }}
            >
              ← Back to {currentSwitch.fromName || currentSwitch.fromRole || 'Admin'}
            </button>
          </div>
        )}

        {/* Desktop Sticky Header */}
        <header className="topbar">
          <span className="topbar-crumb">BillFlow</span>
          <span style={{ color: 'var(--border-strong)' }}>/</span>
          <span className="topbar-title">{TITLES[pathname] ? t(TITLES[pathname]) : ''}</span>
          <span style={{ flex: 1 }} />
          <InstallButton />
          <LangToggle />
        </header>

        {/* Mobile & Tablet Unified Single Sticky Header */}
        <header className="mobile-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              style={{ padding: 6, display: 'flex', alignItems: 'center' }}
            >
              <Menu size={20} />
            </button>
            <NavLink to="/dashboard" className="mobile-header-brand">
              <div className="nav-logo" style={{ width: 26, height: 26, fontSize: 12 }}>B</div>
              <span style={{ fontWeight: 700, fontSize: 14 }}>BillFlow</span>
            </NavLink>
            {TITLES[pathname] && (
              <span style={{ fontSize: 11, background: 'var(--surface-sunken)', padding: '2px 6px', borderRadius: 4, color: 'var(--text-secondary)', maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {t(TITLES[pathname])}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {canCreateBill && pathname !== '/create' && (
              <NavLink to="/create" className="btn btn-primary btn-sm" style={{ padding: '3px 8px', fontSize: 11.5, gap: 4 }}>
                <PlusCircle size={13} /> {t('New')}
              </NavLink>
            )}
            <LangToggle />
            <NavLink to="/profile" style={{ textDecoration: 'none' }}>
              <div className="avatar" style={{ width: 28, height: 28, fontSize: 11 }}>{initials}</div>
            </NavLink>
          </div>
        </header>

        <MobileDrawer isOpen={drawerOpen} onClose={() => setDrawerOpen(false)} />

        {routes}

        <MobileBottomNav onOpenMenu={() => setDrawerOpen(true)} />
      </main>
    </div>
  )
}

// Applies the user's saved language once the profile is loaded
function LocaleSync() {
  const { profile } = useAuth()
  useEffect(() => {
    if (profile?.locale && profile.locale !== getLang()) setLang(profile.locale)
  }, [profile?.locale])
  return null
}

export default function App() {
  const [lang, setL] = useState(getLang())
  useEffect(() => {
    document.documentElement.lang = lang
    return onLangChange(setL)
  }, [])

  return (
    <AuthProvider>
      <LocaleSync />
      <Router>
        <AppLayout key={lang} />
      </Router>
    </AuthProvider>
  )
}
