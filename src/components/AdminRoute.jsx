import FullPageSpinner from './FullPageSpinner'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

export default function AdminRoute({ children }) {
  const { user, isAdmin, loading } = useAuth()

  if (loading) {
    return <FullPageSpinner />
  }

  if (!user || !isAdmin) return <Navigate to="/dashboard" replace />
  return children
}
