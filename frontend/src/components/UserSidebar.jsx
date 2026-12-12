import { NavLink } from 'react-router-dom'

const ITEMS = [
  { to: '/', end: true, label: 'My APIs', icon: 'dns' },
  { to: '/quota', label: 'Request more APIs', icon: 'upgrade' },
  { to: '/profile', label: 'Profile', icon: 'person' },
]

const cls = ({ isActive }) => `side-link ${isActive ? 'active' : ''}`

export default function UserSidebar() {
  return (
    <>
      {/* desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 shrink-0 gap-1 p-4"
        style={{ background: 'var(--surface)', borderRight: '1px solid var(--outline-variant)' }}>
        {ITEMS.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={cls}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{i.icon}</span>
            <span className="flex-1">{i.label}</span>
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
