import { BrowserRouter as Router, Routes, Route, Navigate, NavLink, useNavigate, useLocation } from 'react-router-dom'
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
import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { ROLE_LABELS } from './utils/roles'
import { LayoutDashboard, PlusCircle, History, LogOut, ShieldCheck, User, CheckSquare, Users, FileStack, Plane, Wallet, Settings as SettingsIcon } from 'lucide-react'

const TITLES = {
  '/dashboard': 'Dashboard',
  '/create': 'New claim',
  '/history': 'My claims',
  '/profile': 'Profile',
  '/admin': 'All claims',
  '/approvals': 'Approvals',
  '/team': 'Team',
  '/policies': 'Policies',
  '/requests': 'Travel requests',
  '/advances': 'Cash advances',
  '/settings': 'Settings',
}

function Sidebar() {
  const { user, profile, org, role, isAdmin, isFinance, canApprove, signOut } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [queueCount, setQueueCount] = useState(0)

  useEffect(() => {
    if (!canApprove) return
    supabase.rpc('my_approval_queue').then(({ data, error }) => { if (!error) setQueueCount((data || []).length) })
  }, [canApprove, pathname])

  const handleLogout = async () => {
    await signOut()
    navigate('/login')
  }

  const link = ({ isActive }) => `sb-link${isActive ? ' active' : ''}`
  const name = profile?.employee_name || user.email.split('@')[0]
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U'

  return (
    <aside className="sidebar">
      <NavLink to="/dashboard" className="sb-brand">
        <div className="nav-logo">B</div>
        <span className="sb-brand-name">BillFlow</span>
      </NavLink>

      {org && (
        <div className="org-chip">
          <div className="org-chip-logo">{org.name.slice(0, 1).toUpperCase()}</div>
          <div style={{ minWidth: 0, lineHeight: 1.25 }}>
            <div style={{ fontWeight: 500, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{org.name}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{ROLE_LABELS[role]}</div>
          </div>
        </div>
      )}

      <nav className="sb-nav">
        <NavLink to="/dashboard" className={link}><LayoutDashboard size={16} /><span>Dashboard</span></NavLink>
        <NavLink to="/create" className={link}><PlusCircle size={16} /><span>New claim</span></NavLink>
        <NavLink to="/history" className={link}><History size={16} /><span>My claims</span></NavLink>
        <NavLink to="/requests" className={link}><Plane size={16} /><span>Travel requests</span></NavLink>
        <NavLink to="/advances" className={link}><Wallet size={16} /><span>{isFinance ? 'Cash advances' : 'My advances'}</span></NavLink>
        {canApprove && (
          <NavLink to="/approvals" className={link}><CheckSquare size={16} /><span>Approvals</span>{queueCount > 0 && <em className="sb-count" style={{ fontStyle: 'normal' }}>{queueCount}</em>}</NavLink>
        )}
        {isFinance && <NavLink to="/admin" className={link}><FileStack size={16} /><span>All claims</span></NavLink>}
        {(isAdmin || isFinance) && <div className="sb-section">Workspace</div>}
        {isAdmin && <NavLink to="/team" className={link}><Users size={16} /><span>Team</span></NavLink>}
        {isFinance && <NavLink to="/policies" className={link}><ShieldCheck size={16} /><span>Policies</span></NavLink>}
        {isAdmin && <NavLink to="/settings" className={link}><SettingsIcon size={16} /><span>Settings</span></NavLink>}
        <div className="sb-section">Account</div>
        <NavLink to="/profile" className={link}><User size={16} /><span>Profile</span></NavLink>
      </nav>

      <div className="sb-user">
        <div className="avatar">{initials}</div>
        <div className="sb-user-meta">
          <div className="sb-user-name">{name}</div>
          <div className="sb-user-sub">{profile?.designation || user.email}</div>
        </div>
        <button onClick={handleLogout} className="btn btn-ghost btn-sm" title="Sign out" aria-label="Sign out">
          <LogOut size={15} />
        </button>
      </div>
    </aside>
  )
}

function AppLayout() {
  const { user, hasOrg } = useAuth()
  const { pathname } = useLocation()
  const routes = (
    <Routes>
      <Route path="/login"     element={<Login />} />
      <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
      <Route path="/create"    element={<ProtectedRoute><CreateClaim /></ProtectedRoute>} />
      <Route path="/history"   element={<ProtectedRoute><ClaimHistory /></ProtectedRoute>} />
      <Route path="/profile"   element={<ProtectedRoute><Profile /></ProtectedRoute>} />
      <Route path="/admin"     element={<AdminRoute><AdminDashboard /></AdminRoute>} />
      <Route path="/onboarding" element={<ProtectedRoute><Onboarding /></ProtectedRoute>} />
      <Route path="/approvals" element={<ProtectedRoute roles={['manager', 'finance', 'admin']}><Approvals /></ProtectedRoute>} />
      <Route path="/team"      element={<ProtectedRoute roles={['admin']}><Team /></ProtectedRoute>} />
      <Route path="/policies"  element={<ProtectedRoute roles={['finance', 'admin']}><Policies /></ProtectedRoute>} />
      <Route path="/requests"  element={<ProtectedRoute><TravelRequests /></ProtectedRoute>} />
      <Route path="/advances"  element={<ProtectedRoute><Advances /></ProtectedRoute>} />
      <Route path="/settings"  element={<ProtectedRoute roles={['admin']}><Settings /></ProtectedRoute>} />
      <Route path="/"          element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )

  if (!user || !hasOrg || pathname === '/login' || pathname === '/onboarding') return routes

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <header className="topbar">
          <span className="topbar-crumb">BillFlow</span>
          <span style={{ color: 'var(--border-strong)' }}>/</span>
          <span className="topbar-title">{TITLES[pathname] || ''}</span>
        </header>
        {routes}
      </main>
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Router>
        <AppLayout />
      </Router>
    </AuthProvider>
  )
}
