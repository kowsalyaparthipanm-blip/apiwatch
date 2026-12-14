import { NavLink } from 'react-router-dom'

const ITEMS = [
  { to: '/admin', end: true, label: 'Overview', icon: 'dashboard' },
  { to: '/admin/users', label: 'Users', icon: 'group' },
  { to: '/admin/apis', label: 'All APIs', icon: 'dns' },
  { to: '/admin/incidents', label: 'Incidents & Alerts', icon: 'report' },
  { to: '/admin/quota-requests', label: 'Quota requests', icon: 'upgrade' },
  { to: '/admin/announcements', label: 'Announcements', icon: 'campaign' },
  { to: '/admin/reports', label: 'Reports', icon: 'analytics' },
  { to: '/admin/forecast', label: 'Forecast', icon: 'trending_up' },
  { to: '/admin/audit', label: 'Audit log', icon: 'history' },
  { to: '/admin/suspicious', label: 'Suspicious activity', icon: 'gpp_maybe' },
  { to: '/admin/system', label: 'System health', icon: 'monitor_heart' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
  { to: '/admin/ml', label: 'ML health', icon: 'psychology' },
]

const cls = ({ isActive }) => `side-link ${isActive ? 'active' : ''}`

export default function AdminSidebar({ openIncidents = 0, pendingQuota = 0 }) {
  return (
    <>
      {/* desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 shrink-0 gap-1 p-4"
        style={{ background: 'var(--surface)', borderRight: '1px solid var(--outline-variant)' }}>
        {ITEMS.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={cls}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{i.icon}</span>
            <span className="flex-1">{i.label}</span>
            {i.to === '/admin/incidents' && openIncidents > 0 && (
              <span className="pill pill-err" style={{ padding: '0 6px' }}>{openIncidents}</span>
            )}
            {i.to === '/admin/quota-requests' && pendingQuota > 0 && (
              <span className="pill pill-warn" style={{ padding: '0 6px' }}>{pendingQuota}</span>
            )}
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
          </NavLink>
        ))}
      </nav>
    </>
  )
}
