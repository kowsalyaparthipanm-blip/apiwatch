import { Routes, Route, Navigate } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import ApiDetail from './pages/ApiDetail'
import Login from './pages/Login'
import Admin from './pages/Admin'
import Profile from './pages/Profile'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import Layout from './components/Layout'
import { getToken, getRole } from './lib/api'

function Protected({ children }) {
  return getToken() ? <Layout>{children}</Layout> : <Navigate to="/login" replace />
}

// user-only home: admin gets sent to the admin panel
function UserHome({ children }) {
  if (!getToken()) return <Navigate to="/login" replace />
  if (getRole() === 'admin') return <Navigate to="/admin" replace />
  return <Layout>{children}</Layout>
}

function AdminOnly({ children }) {
  if (!getToken()) return <Navigate to="/login" replace />
  return getRole() === 'admin' ? <Layout>{children}</Layout> : <Navigate to="/" replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/" element={<UserHome><Dashboard /></UserHome>} />
      <Route path="/apis/:id" element={<Protected><ApiDetail /></Protected>} />
      <Route path="/profile" element={<Protected><Profile /></Protected>} />
      <Route path="/admin" element={<AdminOnly><Admin /></AdminOnly>} />
    </Routes>
  )
}