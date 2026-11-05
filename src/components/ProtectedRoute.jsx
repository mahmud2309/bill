import FullPageSpinner from './FullPageSpinner'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

// roles: optional list of roles allowed on this route
// requireCanCreateBill: boolean - forbids Admins & non-billers from entering bill creation routes
export default function ProtectedRoute({ children, roles, requireCanCreateBill, requireSuperAdmin }) {
  const { user, profile, role, loading, hasOrg, isSuperAdmin, isSuspended, canCreateBill, signOut } = useAuth()
  const { pathname, search } = useLocation()

  if (loading) return <FullPageSpinner />
  if (!user) return <Navigate to={`/login${search}`} replace />

  // SuperAdmin and the master /platform panel are never blocked by tenant suspension
  if (isSuspended && !isSuperAdmin && pathname !== '/platform') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
        <div className="card" style={{ maxWidth: 480, padding: 32 }}>
          <h2 style={{ color: 'var(--danger)', marginBottom: 8, fontSize: '1.25rem' }}>Workspace Inactive</h2>
          <p className="text-muted" style={{ marginBottom: 20, fontSize: '0.9rem' }}>
            This organization workspace or account is currently inactive. Please contact the platform administrator.
          </p>
          <button className="btn btn-secondary" onClick={signOut}>Sign Out</button>
        </div>
      </div>
    )
  }

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/dashboard" replace />
  }

  // Signed in but not in an organization yet -> onboarding
  if (profile !== undefined && !hasOrg && pathname !== '/onboarding' && pathname !== '/platform') {
    return <Navigate to={`/onboarding${search}`} replace />
  }

  // Strict check: Admins and users without bill creation permission cannot access /create
  if (requireCanCreateBill && !canCreateBill) {
    return <Navigate to="/dashboard" replace />
  }

  if (roles && !roles.includes(role) && !isSuperAdmin) {
    return <Navigate to="/dashboard" replace />
  }

  return children
}
