import FullPageSpinner from './FullPageSpinner'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

// roles: optional list of roles allowed on this route (e.g. ['admin', 'finance'])
export default function ProtectedRoute({ children, roles }) {
  const { user, profile, role, loading, hasOrg } = useAuth()
  const { pathname, search } = useLocation()

  if (loading) return <FullPageSpinner />
  if (!user) return <Navigate to={`/login${search}`} replace />

  // Signed in but not in an organization yet → onboarding (create org / accept invite)
  if (profile !== undefined && !hasOrg && pathname !== '/onboarding') {
    return <Navigate to={`/onboarding${search}`} replace />
  }
  if (roles && !roles.includes(role)) return <Navigate to="/dashboard" replace />

  return children
}
