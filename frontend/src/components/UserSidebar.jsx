import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { getIncidentStats } from '../lib/api'

const ITEMS = [
  { to: '/', end: true, label: 'Overview', icon: 'dashboard' },
  { to: '/apis', label: 'API Management', icon: 'dns' },
  { to: '/incidents', label: 'Incidents & Alerts', icon: 'notifications_active', badge: 'incidents' },
  { to: '/realtime', label: 'Real-Time', icon: 'monitor_heart' },
  { to: '/analytics', label: 'Analytics & Reports', icon: 'analytics' },
  { to: '/forecast', label: 'AI Risk & Forecasting', icon: 'query_stats' },
  { to: '/maintenance', label: 'Maintenance', icon: 'build' },
  { to: '/status-page', label: 'Status Page', icon: 'public' },
  { to: '/quota', label: 'Request more APIs', icon: 'upgrade' },
  { to: '/profile', label: 'Profile', icon: 'person' },
]

const cls = ({ isActive }) => `side-link ${isActive ? 'active' : ''}`

export default function UserSidebar() {
  const [open, setOpen] = useState(0)   // open incidents, shown as a red badge

  useEffect(() => {
    let alive = true
    const load = () =>
      getIncidentStats(168).then((s) => alive && setOpen(s.open_now || 0)).catch(() => {})
    load()
    const t = setInterval(load, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const badge = (i) =>
    i.badge === 'incidents' && open > 0
      ? <span className="pill pill-err" style={{ padding: '0 6px' }}>{open}</span>
      : null

  return (
    <>
      {/* desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 shrink-0 gap-1 p-4"
        style={{ background: 'var(--surface)', borderRight: '1px solid var(--outline-variant)' }}>
        {ITEMS.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={cls}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{i.icon}</span>
            <span className="flex-1">{i.label}</span>
            {badge(i)}
          </NavLink>
        ))}
      </aside>

      {/* mobile: horizontal scroll tabs */}
      <nav className="lg:hidden flex gap-2 overflow-x-auto p-3"
        style={{ background: 'var(--surface)', borderBottom: '1px solid var(--outline-variant)' }}>
        {ITEMS.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={cls}
            style={{ width: 'auto', whiteSpace: 'nowrap' }}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{i.icon}</span>
            {i.label}
            {badge(i)}
          </NavLink>
        ))}
      </nav>
    </>
  )
}
