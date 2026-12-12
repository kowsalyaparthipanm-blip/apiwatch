import { useLocation } from 'react-router-dom'
import Navbar from './Navbar'
import ErrorBoundary from './ErrorBoundary'
import UserSidebar from './UserSidebar'
import AnnouncementBanner from './AnnouncementBanner'
import { getRole } from '../lib/api'

export default function Layout({ children }) {
  const isAdmin = getRole() === 'admin'
  const { pathname } = useLocation()
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <AnnouncementBanner />
      <div className="flex flex-1 flex-col lg:flex-row">
        {!isAdmin && <UserSidebar />}
        <main className="flex-1 min-w-0 w-full max-w-7xl mx-auto p-6"><ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary></main>
      </div>
    </div>
  )
}
