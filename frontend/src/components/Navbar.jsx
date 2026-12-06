import { useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { clearSession, getRole } from '../lib/api'
import { getTheme, applyTheme } from '../lib/theme'

const linkCls = ({ isActive }) =>
  `px-3 py-1.5 rounded-lg text-sm transition ${
    isActive
      ? 'bg-white/25 text-white font-semibold'
      : 'text-white/80 hover:bg-white/15 hover:text-white'
  }`

export default function Navbar() {
  const navigate = useNavigate()
  const email = localStorage.getItem('email')
  const role = getRole()
  const isAdmin = role === 'admin'
  const [theme, setTheme] = useState(getTheme)

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setTheme(next)
  }

  function logout() {
    clearSession()
    navigate('/login')
  }

  return (
    <nav className="app-navbar sticky top-0 z-10 shadow-lg">
      <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to={isAdmin ? '/admin' : '/'} className="text-xl font-extrabold text-white mr-2">
            📡 APIWatch
          </Link>
          {isAdmin ? (
            <NavLink to="/admin" className={linkCls}>Admin</NavLink>
          ) : (
            <NavLink to="/" end className={linkCls}>Dashboard</NavLink>
          )}
          <NavLink to="/profile" className={linkCls}>Profile</NavLink>
        </div>
        <div className="flex items-center gap-3 text-sm text-white">
          <button
            onClick={toggleTheme}
            title="Toggle dark mode"
            className="px-2 py-1 rounded-lg hover:bg-white/20 text-base"
          >
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
          <span className="hidden sm:inline text-white/90">{email}</span>
          {role && (
            <span className="text-xs bg-white/25 rounded-full px-2.5 py-0.5 font-medium">
              {role}
            </span>
          )}
          <button
            onClick={logout}
            className="bg-white/20 hover:bg-white/30 rounded-lg px-3 py-1 font-medium"
          >
            Logout
          </button>
        </div>
      </div>
    </nav>
  )
}