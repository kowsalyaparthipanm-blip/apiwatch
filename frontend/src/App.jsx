import { Routes, Route, Navigate } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import ApiDetail from './pages/ApiDetail'
import Login from './pages/Login'
import Admin from './pages/Admin'
import Profile from './pages/Profile'
import Layout from './components/Layout'
import { getToken, getRole } from './lib/api'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'

function Protected({ children }) {
  return getToken() ? <Layout>{children}</Layout> : <Navigate to="/login" replace />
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
      <Route path="/" element={<Protected><Dashboard /></Protected>} />
      <Route path="/apis/:id" element={<Protected><ApiDetail /></Protected>} />
      <Route path="/profile" element={<Protected><Profile /></Protected>} />
      <Route path="/admin" element={<AdminOnly><Admin /></AdminOnly>} />
    </Routes>
  )
}