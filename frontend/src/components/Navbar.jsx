import { Link, NavLink, useNavigate } from 'react-router-dom'
import { clearSession, getRole } from '../lib/api'
import ThemeToggle from './ThemeToggle'
import NotificationBell from './NotificationBell'
import UserBell from './UserBell'

const linkCls = ({ isActive }) =>
  `text-sm font-semibold text-white underline-offset-4 ${
    isActive ? 'underline' : 'opacity-90 hover:underline hover:opacity-100'
  }`

export default function Navbar() {
  const navigate = useNavigate()
  const email = localStorage.getItem('email')
  const role = getRole()
  const isAdmin = role === 'admin'

  function logout() {
    clearSession()
    navigate('/login')
  }

  return (
    <header className="brand-gradient sticky top-0 z-30 text-white shadow-sm">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link to={isAdmin ? '/admin' : '/'} className="flex items-center gap-2">
            <span className="text-xl" aria-hidden="true">📡</span>
            <span className="text-lg font-semibold">APIWatch</span>
          </Link>
          <nav className="hidden sm:flex items-center gap-4">
            {isAdmin ? (
              <NavLink to="/admin" className={linkCls}>Admin</NavLink>
            ) : (
              <NavLink to="/" end className={linkCls}>Overview</NavLink>
            )}
            <NavLink to="/profile" className={linkCls}>Profile</NavLink>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin ? <NotificationBell /> : <UserBell />}
          <ThemeToggle />
          <span className="hidden md:inline text-[13px]">{email}</span>
          {role && (
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium capitalize"
              style={{ background: 'var(--surface)', color: 'var(--text)' }}>
              {role}
            </span>
          )}
          <button
            onClick={logout}
            className="px-3 py-1.5 rounded-lg text-xs font-medium"
            style={{ background: 'var(--surface)', color: 'var(--text)' }}
          >
            Logout
          </button>
        </div>
      </div>
    </header>
  )
}
