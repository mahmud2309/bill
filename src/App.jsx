import { BrowserRouter as Router, Routes, Route, Navigate, NavLink, useNavigate } from 'react-router-dom'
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

function Navbar() {
  const { user, isAdmin, signOut } = useAuth()
  const navigate = useNavigate()

  if (!user) return null

  const handleLogout = async () => {
    await signOut()
    navigate('/login')
  }

  return (
    <nav className="navbar">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
        <NavLink to={isAdmin ? '/admin' : '/dashboard'} className="nav-brand">
          <div className="nav-logo">BF</div>
          <span style={{ fontWeight: 700, fontSize: '1.05rem', letterSpacing: '-0.02em' }}>BillFlow</span>
        </NavLink>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {isAdmin ? (
            /* Admin nav */
            <NavLink to="/admin" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              <ShieldCheck size={15} />
              <span className="hide-mobile">Admin Panel</span>
            </NavLink>
          ) : (
            /* User nav */
            <>
              <NavLink to="/dashboard" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                <LayoutDashboard size={15} />
                <span className="hide-mobile">Dashboard</span>
              </NavLink>
              <NavLink to="/create" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                <PlusCircle size={15} />
                <span className="hide-mobile">New Claim</span>
              </NavLink>
              <NavLink to="/history" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                <History size={15} />
                <span className="hide-mobile">History</span>
              </NavLink>
              <NavLink to="/profile" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                <User size={15} />
                <span className="hide-mobile">Profile</span>
              </NavLink>
            </>
          )}

          <div style={{ width: 1, height: 20, background: 'var(--border)', margin: '0 6px' }} />

          {isAdmin && (
            <span className="badge badge-default hide-mobile" style={{ marginRight: 4 }}>Admin</span>
          )}

          <span className="hide-mobile" style={{ fontSize: '0.8rem', color: 'var(--text-muted)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {user.email}
          </span>

          <button onClick={handleLogout} className="nav-link" title="Sign out">
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </nav>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Router>
        <Navbar />
        <Routes>
          <Route path="/login"     element={<Login />} />
          <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/create"    element={<ProtectedRoute><CreateClaim /></ProtectedRoute>} />
          <Route path="/history"   element={<ProtectedRoute><ClaimHistory /></ProtectedRoute>} />
          <Route path="/profile"   element={<ProtectedRoute><Profile /></ProtectedRoute>} />
          <Route path="/admin"     element={<AdminRoute><AdminDashboard /></AdminRoute>} />
          <Route path="/"          element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Router>
    </AuthProvider>
  )
}
