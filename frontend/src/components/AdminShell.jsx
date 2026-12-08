import { useEffect, useState } from 'react'
import Navbar from './Navbar'
import AdminSidebar from './AdminSidebar'
import { getAllIncidents } from '../lib/api'

// Navbar on top, sidebar on the left, page content on the right
export default function AdminShell({ children }) {
  const [open, setOpen] = useState(0)

  useEffect(() => {
    let alive = true
    const load = () =>
      getAllIncidents()
        .then((list) => alive && setOpen(list.filter((i) => i.status === 'open').length))
        .catch(() => {})
    load()
    const t = setInterval(load, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <div className="flex flex-1 flex-col lg:flex-row">
        <AdminSidebar openIncidents={open} />
        <main className="flex-1 min-w-0 p-6 max-w-7xl w-full mx-auto flex flex-col gap-6">
          {children}
        </main>
      </div>
    </div>
  )
}
