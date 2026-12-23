import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { apiFetch, setSession, pingServer } from '../lib/api'
import AuthShell from '../components/AuthShell'

const MAX_WAIT = 15

function Banner({ tone, icon, title, children }) {
  return (
    <div role="status" className={`banner banner-${tone}`}>
      <span className="material-symbols-outlined" style={{ fontSize: 20, color: 'var(--accent)' }}>{icon}</span>
      <div className="flex-1">
        <p className="text-sm font-semibold" style={{ color: 'var(--accent)' }}>{title}</p>
        <p className="text-[13px] muted">{children}</p>
      </div>
    </div>
  )
}

export default function Login() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState(params.get('mode') === 'signup' ? 'signup' : 'login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [role, setRole] = useState('user')
  const [adminCode, setAdminCode] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [mfaToken, setMfaToken] = useState(null)   // set after the password step when 2FA is on
  const [code, setCode] = useState('')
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
      if (data.mfa_required) {
        setMfaToken(data.mfa_token)
        setCode('')
        return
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

  async function submitCode(e) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const res = await apiFetch('/auth/login/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfa_token: mfaToken, code: code.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 401 && /expired/i.test(data.detail || '')) setMfaToken(null)   // start again
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Enter the code from your app')
      }
      setSession(data.access_token, data.email, data.role)
      navigate(data.role === 'admin' ? '/admin' : '/')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const banner = waiting ? (
    <Banner tone="info" icon="cloud_sync" title={`Server is waking up${dots}`}>
      Cold-start workers are initializing. {seconds}s elapsed.
    </Banner>
  ) : slow ? (
    <Banner tone="warn" icon="hourglass_top" title="Server is still starting">
      You can try logging in now.
    </Banner>
  ) : server === 'failed' ? (
    <Banner tone="err" icon="cloud_off" title="Server is not responding">
      Please refresh the page and try again.
    </Banner>
  ) : null

  if (mfaToken) {
    return (
      <AuthShell banner={banner}>
        <form onSubmit={submitCode} className="flex flex-col gap-4">
          <div>
            <h1 className="text-xl font-semibold">Two-factor login</h1>
            <p className="text-sm muted mt-1">
              Enter the 6-digit code from your authenticator app. If you lost your phone, use a recovery code.
            </p>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="label">Code</span>
            <input autoFocus required className="field mono" autoComplete="one-time-code" maxLength={20}
              value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          {error && <p className="text-sm" role="alert" style={{ color: 'var(--err-fg)' }}>{error}</p>}
          <button disabled={busy} className="btn-primary w-full">{busy ? 'Please wait...' : 'Verify'}</button>
          <button type="button" className="text-sm muted underline"
            onClick={() => { setMfaToken(null); setCode(''); setError(null) }}>Back to log in</button>
        </form>
      </AuthShell>
    )
  }

  return (
    <AuthShell banner={banner}>
      <div role="tablist" aria-label="Authentication mode" className="seg">
        {['login', 'signup'].map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => { setMode(m); setError(null) }}
            className={`seg-btn ${mode === m ? 'active' : ''}`}
          >
            {m === 'login' ? 'Log in' : 'Sign up'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="label">Email</span>
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            className="field" placeholder="you@example.com" />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="label">Password</span>
          <div className="relative flex items-center">
            <input required type={showPw ? 'text' : 'password'} minLength={6} value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field" style={{ paddingRight: 40 }} placeholder="Minimum 6 characters" />
            <button type="button" onClick={() => setShowPw(!showPw)}
              aria-label="Toggle password visibility" className="absolute right-3 muted">
              <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                {showPw ? 'visibility_off' : 'visibility'}
              </span>
            </button>
          </div>
        </label>

        {mode === 'signup' && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="label">Sign up as</span>
              <select value={role} onChange={(e) => setRole(e.target.value)} className="field">
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            {role === 'admin' && (
              <label className="flex flex-col gap-1.5">
                <span className="label">Admin code</span>
                <input required type="password" value={adminCode}
                  onChange={(e) => setAdminCode(e.target.value)}
                  className="field" placeholder="Enter the admin code" />
              </label>
            )}
          </>
        )}

        {mode === 'login' && (
          <div className="flex justify-end">
            <Link to="/forgot-password" className="text-xs font-medium text-brand-indigo hover:underline">
              Forgot password?
            </Link>
          </div>
        )}

        {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}

        <button disabled={busy || waiting} className="btn-primary w-full">
          {waiting ? `Please wait${dots}` : busy ? 'Please wait...' : mode === 'login' ? 'Log in' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  )
}
