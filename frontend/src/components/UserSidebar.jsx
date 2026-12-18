import { NavLink } from 'react-router-dom'

const ITEMS = [
  { to: '/', end: true, label: 'Overview', icon: 'dashboard' },
  { to: '/apis', label: 'My APIs', icon: 'dns' },
  { to: '/incidents', label: 'Incidents & Alerts', icon: 'report' },
  { to: '/risk', label: 'AI Risk', icon: 'psychology' },
  { to: '/insights', label: 'Insights', icon: 'insights' },
]

const cls = ({ isActive }) => `side-link ${isActive ? 'active' : ''}`

export default function UserSidebar({ openIncidents = 0 }) {
  return (
    <>
      {/* desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 shrink-0 gap-1 p-4"
        style={{ background: 'var(--surface)', borderRight: '1px solid var(--outline-variant)' }}>
        {ITEMS.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={cls}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{i.icon}</span>
            <span className="flex-1">{i.label}</span>
            {i.to === '/incidents' && openIncidents > 0 && (
              <span className="pill pill-err" style={{ padding: '0 6px' }}>{openIncidents}</span>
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
