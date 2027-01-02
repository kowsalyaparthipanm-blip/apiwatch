import { Routes, Route, Navigate } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import UserOverview from './pages/UserOverview'
import UserIncidents from './pages/UserIncidents'
import UserForecast from './pages/UserForecast'
import ApiDetail from './pages/ApiDetail'
import Login from './pages/Login'
import Landing from './pages/Landing'
import Profile from './pages/Profile'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import CancelDeletion from './pages/CancelDeletion'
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
import AdminQuotaRequests from './pages/AdminQuotaRequests'
import AdminAnnouncements from './pages/AdminAnnouncements'
import AdminSuspicious from './pages/AdminSuspicious'
import QuotaRequests from './pages/QuotaRequests'
import UserStatusPage from './pages/UserStatusPage'
import UserMaintenance from './pages/UserMaintenance'
import UserRealtime from './pages/UserRealtime'
import UserAnalytics from './pages/UserAnalytics'
import UserIncidentDetail from './pages/UserIncidentDetail'
import PublicStatus from './pages/PublicStatus'
import Layout from './components/Layout'
import AdminShell from './components/AdminShell'
import { getToken, getRole } from './lib/api'

function Protected({ children }) {
  return getToken() ? <Layout>{children}</Layout> : <Navigate to="/login" replace />
}

// "/" : visitors see the landing page, admins go to the console, users see their dashboard
function Home() {
  if (!getToken()) return <Landing />
  if (getRole() === 'admin') return <Navigate to="/admin" replace />
  return <Layout><UserOverview /></Layout>
}

// /login (and friends): already signed-in people skip straight to their home
function PublicOnly({ children }) {
  if (!getToken()) return children
  return <Navigate to={getRole() === 'admin' ? '/admin' : '/'} replace />
}

function AdminOnly({ children }) {
  if (!getToken()) return <Navigate to="/login" replace />
  return getRole() === 'admin' ? <AdminShell>{children}</AdminShell> : <Navigate to="/" replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/cancel-deletion" element={<CancelDeletion />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route path="/" element={<Home />} />
      <Route path="/apis" element={<Protected><Dashboard /></Protected>} />
      <Route path="/incidents" element={<Protected><UserIncidents /></Protected>} />
      <Route path="/forecast" element={<Protected><UserForecast /></Protected>} />
      <Route path="/apis/:id" element={<Protected><ApiDetail /></Protected>} />
      <Route path="/profile" element={<Protected><Profile /></Protected>} />
      <Route path="/quota" element={<Protected><QuotaRequests /></Protected>} />
      <Route path="/status-page" element={<Protected><UserStatusPage /></Protected>} />
      <Route path="/maintenance" element={<Protected><UserMaintenance /></Protected>} />
      <Route path="/realtime" element={<Protected><UserRealtime /></Protected>} />
      <Route path="/analytics" element={<Protected><UserAnalytics /></Protected>} />
      <Route path="/incidents/:id" element={<Protected><UserIncidentDetail /></Protected>} />

      {/* public: anyone with the link can open it, no login and no app layout */}
      <Route path="/status/:slug" element={<PublicStatus />} />

      <Route path="/admin" element={<AdminOnly><AdminOverview /></AdminOnly>} />
      <Route path="/admin/users/:id" element={<AdminOnly><AdminUserDetail /></AdminOnly>} />
      <Route path="/admin/users" element={<AdminOnly><AdminUsers /></AdminOnly>} />
      <Route path="/admin/apis" element={<AdminOnly><AdminApis /></AdminOnly>} />
      <Route path="/admin/incidents" element={<AdminOnly><AdminIncidents /></AdminOnly>} />
      <Route path="/admin/quota-requests" element={<AdminOnly><AdminQuotaRequests /></AdminOnly>} />
      <Route path="/admin/suspicious" element={<AdminOnly><AdminSuspicious /></AdminOnly>} />
      <Route path="/admin/announcements" element={<AdminOnly><AdminAnnouncements /></AdminOnly>} />
      <Route path="/admin/reports" element={<AdminOnly><AdminReports /></AdminOnly>} />
      <Route path="/admin/forecast" element={<AdminOnly><AdminForecast /></AdminOnly>} />
      <Route path="/admin/audit" element={<AdminOnly><AdminAudit /></AdminOnly>} />
      <Route path="/admin/system" element={<AdminOnly><AdminSystem /></AdminOnly>} />
      <Route path="/admin/settings" element={<AdminOnly><AdminSettings /></AdminOnly>} />
      <Route path="/admin/ml" element={<AdminOnly><AdminMl /></AdminOnly>} />

      {/* unknown address: go home instead of a blank page */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
