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
import { LayoutDashboard, PlusCircle, History, LogOut, ShieldCheck, User } from 'lucide-react'

const TITLES = {
  '/dashboard': 'Dashboard',
  '/create': 'New claim',
  '/history': 'My claims',
  '/profile': 'Profile',
  '/admin': 'Admin · Claims & approvals',
}

function Sidebar() {
  const { user, profile, isAdmin, signOut } = useAuth()
  const navigate = useNavigate()

  const handleLogout = async () => {
    await signOut()
    navigate('/login')
  }

  const link = ({ isActive }) => `sb-link${isActive ? ' active' : ''}`
  const name = profile?.employee_name || user.email.split('@')[0]
  const initials = name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U'

  return (
    <aside className="sidebar">
      <NavLink to={isAdmin ? '/admin' : '/dashboard'} className="sb-brand">
        <div className="nav-logo">B</div>
        <span className="sb-brand-name">BillFlow</span>
      </NavLink>

      <nav className="sb-nav">
        {isAdmin ? (
          <>
            <NavLink to="/admin" className={link}><ShieldCheck size={16} /><span>Claims &amp; approvals</span></NavLink>
          </>
        ) : (
          <>
            <NavLink to="/dashboard" className={link}><LayoutDashboard size={16} /><span>Dashboard</span></NavLink>
            <NavLink to="/create" className={link}><PlusCircle size={16} /><span>New claim</span></NavLink>
            <NavLink to="/history" className={link}><History size={16} /><span>My claims</span></NavLink>
          </>
        )}
        <div className="sb-section">Account</div>
        <NavLink to="/profile" className={link}><User size={16} /><span>Profile</span></NavLink>
      </nav>

      <div className="sb-user">
        <div className="avatar">{initials}</div>
        <div className="sb-user-meta">
          <div className="sb-user-name">{name}</div>
          <div className="sb-user-sub">{isAdmin ? 'Admin' : (profile?.designation || user.email)}</div>
        </div>
        <button onClick={handleLogout} className="btn btn-ghost btn-sm" title="Sign out" aria-label="Sign out">
          <LogOut size={15} />
        </button>
      </div>
    </aside>
  )
}

function AppLayout() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const routes = (
    <Routes>
      <Route path="/login"     element={<Login />} />
      <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
      <Route path="/create"    element={<ProtectedRoute><CreateClaim /></ProtectedRoute>} />
      <Route path="/history"   element={<ProtectedRoute><ClaimHistory /></ProtectedRoute>} />
      <Route path="/profile"   element={<ProtectedRoute><Profile /></ProtectedRoute>} />
      <Route path="/admin"     element={<AdminRoute><AdminDashboard /></AdminRoute>} />
      <Route path="/"          element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )

  if (!user || pathname === '/login') return routes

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
