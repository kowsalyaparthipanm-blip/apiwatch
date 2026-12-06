import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiFetch, setSession, pingServer } from '../lib/api'

const MAX_WAIT = 15

export default function Login() {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('user')
  const [adminCode, setAdminCode] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [server, setServer] = useState('checking')
  const [seconds, setSeconds] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let alive = true
    pingServer().then((ok) => alive && setServer(ok ? 'ready' : 'failed'))
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (server !== 'checking') return
    const t = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [server])

  const dots = '.'.repeat((seconds % 3) + 1)
  const waiting = server === 'checking' && seconds < MAX_WAIT
  const slow = server === 'checking' && seconds >= MAX_WAIT

  async function submit(e) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const body = { email, password }
      if (mode === 'signup') {
        body.role = role
        if (role === 'admin') body.admin_code = adminCode
      }
      const res = await apiFetch(`/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : 'Enter a valid email and a password of at least 6 characters'
        )
      }
      setSession(data.access_token, data.email, data.role)
      navigate(data.role === 'admin' ? '/admin' : '/')
    } catch (err) {
      setError(
        err.message === 'Failed to fetch'
          ? 'Cannot reach the server yet. Please try again in a few seconds.'
          : err.message
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-xl shadow p-8 w-full max-w-sm">
        <h1 className="text-2xl font-bold mb-1">📡 APIWatch</h1>
        <p className="text-gray-500 mb-6">
          {mode === 'login' ? 'Log in to your account' : 'Create a new account'}
        </p>

        <label className="text-xs text-gray-500">Email</label>
        <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          className="border rounded px-3 py-2 w-full mb-4" placeholder="you@example.com" />

        <label className="text-xs text-gray-500">Password</label>
        <input required type="password" minLength={6} value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="border rounded px-3 py-2 w-full mb-4" placeholder="Minimum 6 characters" />

        {mode === 'login' && (
          <p className="text-right text-sm -mt-2 mb-4">
            <Link to="/forgot-password" className="text-blue-600 hover:underline">
              Forgot password?
            </Link>
          </p>
        )}

        {mode === 'signup' && (
          <>
            <label className="text-xs text-gray-500">Sign up as</label>
            <select value={role} onChange={(e) => setRole(e.target.value)}
              className="border rounded px-3 py-2 w-full mb-4 bg-white">
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>

            {role === 'admin' && (
              <>
                <label className="text-xs text-gray-500">Admin code</label>
                <input required type="password" value={adminCode}
                  onChange={(e) => setAdminCode(e.target.value)}
                  className="border rounded px-3 py-2 w-full mb-4" placeholder="Enter the admin code" />
              </>
            )}
          </>
        )}

        {waiting && (
          <div className="flex items-center gap-3 bg-blue-50 text-blue-700 rounded p-3 mb-4 text-sm">
            <span className="w-4 h-4 shrink-0 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
            <span>Server is waking up{dots} {seconds}s</span>
          </div>
        )}
        {slow && (
          <p className="bg-yellow-50 text-yellow-700 rounded p-3 mb-4 text-sm">
            Server is still starting. You can try now.
          </p>
        )}
        {server === 'failed' && (
          <p className="bg-red-50 text-red-700 rounded p-3 mb-4 text-sm">
            Server is not responding. Please refresh and try again.
          </p>
        )}

        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}

        <button disabled={busy || waiting}
          className="bg-blue-600 text-white w-full py-2 rounded disabled:opacity-50">
          {waiting ? `Please wait${dots}` : busy ? 'Please wait...' : mode === 'login' ? 'Log in' : 'Sign up'}
        </button>

        <p className="text-sm text-gray-500 mt-4 text-center">
          {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
          <button type="button" className="text-blue-600 hover:underline"
            onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null) }}>
            {mode === 'login' ? 'Sign up' : 'Log in'}
          </button>
        </p>
      </form>
    </div>
  )
}