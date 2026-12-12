import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import Navbar from './Navbar'
import ErrorBoundary from './ErrorBoundary'
import AdminSidebar from './AdminSidebar'
import AnnouncementBanner from './AnnouncementBanner'
import { getAllIncidents, getQuotaRequests } from '../lib/api'

// Navbar on top, sidebar on the left, page content on the right
export default function AdminShell({ children }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(0)
  const [pendingQuota, setPendingQuota] = useState(0)

  useEffect(() => {
    let alive = true
    const load = () =>
      getAllIncidents()
        .then((list) => alive && setOpen(Array.isArray(list) ? list.filter((i) => i.status === 'open').length : 0))
        .catch(() => {})
    const loadQuota = () =>
      getQuotaRequests('pending')
        .then((list) => alive && setPendingQuota(Array.isArray(list) ? list.length : 0))
        .catch(() => {})
    load()
    loadQuota()
    const t = setInterval(() => { load(); loadQuota() }, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <AnnouncementBanner />
      <div className="flex flex-1 flex-col lg:flex-row">
        <AdminSidebar openIncidents={open} pendingQuota={pendingQuota} />
        <main className="flex-1 min-w-0 p-6 max-w-7xl w-full mx-auto flex flex-col gap-6">
          <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
