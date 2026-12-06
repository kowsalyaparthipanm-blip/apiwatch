import { useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { clearSession, getRole } from '../lib/api'
import { getTheme, applyTheme } from '../lib/theme'

const linkCls = ({ isActive }) =>
  `px-3 py-1.5 rounded text-sm ${
    isActive ? 'bg-blue-100 text-blue-700 font-medium' : 'text-gray-600 hover:bg-gray-100'
  }`

export default function Navbar() {
  const navigate = useNavigate()
  const email = localStorage.getItem('email')
  const role = getRole()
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
    <nav className="bg-white shadow sticky top-0 z-10">
      <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Link to="/" className="text-xl font-bold text-blue-600">APIWatch</Link>
          <NavLink to="/" end className={linkCls}>Dashboard</NavLink>
          {role === 'admin' && <NavLink to="/admin" className={linkCls}>Admin</NavLink>}
          <NavLink to="/profile" className={linkCls}>Profile</NavLink>
        </div>
        <div className="flex items-center gap-3 text-sm text-gray-600">
          <button
            onClick={toggleTheme}
            title="Toggle dark mode"
            className="px-2 py-1 rounded hover:bg-gray-100 text-base"
          >
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
          <span>{email}</span>
          {role && <span className="text-xs bg-gray-200 rounded px-2 py-0.5">{role}</span>}
          <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
        </div>
      </div>
    </nav>
  )
}