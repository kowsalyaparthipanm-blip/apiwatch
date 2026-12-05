import { Routes, Route, Navigate } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import ApiDetail from './pages/ApiDetail'
import Login from './pages/Login'
import Admin from './pages/Admin'
import Profile from './pages/Profile'
import { getToken, getRole } from './lib/api'

function Protected({ children }) {
  return getToken() ? children : <Navigate to="/login" replace />
}

function AdminOnly({ children }) {
  if (!getToken()) return <Navigate to="/login" replace />
  return getRole() === 'admin' ? children : <Navigate to="/" replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Protected><Dashboard /></Protected>} />
      <Route path="/apis/:id" element={<Protected><ApiDetail /></Protected>} />
      <Route path="/profile" element={<Protected><Profile /></Protected>} />
      <Route path="/admin" element={<AdminOnly><Admin /></AdminOnly>} />
    </Routes>
  )
}