import ProtectedRoute from './ProtectedRoute'

// Admin & finance area (claims register). Kept for backwards compatibility.
export default function AdminRoute({ children }) {
  return <ProtectedRoute roles={['admin', 'finance']}>{children}</ProtectedRoute>
}
