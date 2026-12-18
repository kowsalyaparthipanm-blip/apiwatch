
import { Routes, Route, Navigate } from 'react-router-dom'

import ApiDetail from './pages/ApiDetail'
import Login from './pages/Login'
import Landing from './pages/Landing'
import Profile from './pages/Profile'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'

import AdminOverview from './pages/AdminOverview'
import AdminUsers from './pages/AdminUsers'
import AdminApis from './pages/AdminApis'
import AdminIncidents from './pages/AdminIncidents'
import AdminAudit from './pages/AdminAudit'
import AdminMl from './pages/AdminMl'
import AdminSystem from './pages/AdminSystem'
import AdminForecast from './pages/AdminForecast'
import AdminReports from './pages/AdminReports'
import AdminUserDetail from './pages/AdminUserDetail'
import AdminSettings from './pages/AdminSettings'

// User Pages - All files are inside pages folder
import UserOverview from './pages/UserOverview'
import MyApis from './pages/MyApis'
import UserIncidents from './pages/UserIncidents'
import UserRisk from './pages/UserRisk'
import UserInsights from './pages/UserInsights'

import Layout from './components/Layout'
import UserShell from './components/UserShell'
import AdminShell from './components/AdminShell'

import { getToken, getRole } from './lib/api'

// Protected Routes
function Protected({ children }) {
  if (!getToken()) return <Navigate to="/login" replace />

  return getRole() === 'admin'
    ? <Layout>{children}</Layout>
    : <UserShell>{children}</UserShell>
}

// Home Route
function Home() {
  if (!getToken()) return <Landing />

  if (getRole() === 'admin') {
    return <Navigate to="/admin" replace />
  }

  return (
    <UserShell>
      <UserOverview />
    </UserShell>
  )
}

// Public Routes
function PublicOnly({ children }) {
  if (!getToken()) return children

  return (
    <Navigate
      to={getRole() === 'admin' ? '/admin' : '/'}
      replace
    />
  )
}

// Admin Routes
function AdminOnly({ children }) {
  if (!getToken()) return <Navigate to="/login" replace />

  return getRole() === 'admin'
    ? <AdminShell>{children}</AdminShell>
    : <Navigate to="/" replace />
}

// Main App
export default function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={<PublicOnly><Login /></PublicOnly>}
      />

      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route path="/" element={<Home />} />

      {/* User Routes */}
      <Route path="/apis" element={<Protected><MyApis /></Protected>} />
      <Route path="/incidents" element={<Protected><UserIncidents /></Protected>} />
      <Route path="/risk" element={<Protected><UserRisk /></Protected>} />
      <Route path="/insights" element={<Protected><UserInsights /></Protected>} />
      <Route path="/apis/:id" element={<Protected><ApiDetail /></Protected>} />
      <Route path="/profile" element={<Protected><Profile /></Protected>} />

      {/* Admin Routes */}
      <Route path="/admin" element={<AdminOnly><AdminOverview /></AdminOnly>} />
      <Route path="/admin/users/:id" element={<AdminOnly><AdminUserDetail /></AdminOnly>} />
      <Route path="/admin/users" element={<AdminOnly><AdminUsers /></AdminOnly>} />
      <Route path="/admin/apis" element={<AdminOnly><AdminApis /></AdminOnly>} />
      <Route path="/admin/incidents" element={<AdminOnly><AdminIncidents /></AdminOnly>} />
      <Route path="/admin/reports" element={<AdminOnly><AdminReports /></AdminOnly>} />
      <Route path="/admin/forecast" element={<AdminOnly><AdminForecast /></AdminOnly>} />
      <Route path="/admin/audit" element={<AdminOnly><AdminAudit /></AdminOnly>} />
      <Route path="/admin/system" element={<AdminOnly><AdminSystem /></AdminOnly>} />
      <Route path="/admin/settings" element={<AdminOnly><AdminSettings /></AdminOnly>} />
      <Route path="/admin/ml" element={<AdminOnly><AdminMl /></AdminOnly>} />
    </Routes>
  )
}
