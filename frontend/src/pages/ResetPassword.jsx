import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { resetPassword } from '../lib/api'
import AuthShell from '../components/AuthShell'

export default function ResetPassword() {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const [pw, setPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [msg, setMsg] = useState(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setMsg(null)
    if (pw !== confirm) {
      setMsg({ ok: false, text: 'Passwords do not match.' })
      return
    }
    setBusy(true)
    try {
      const r = await resetPassword(token, pw)
      setMsg({ ok: true, text: r.detail })
      setDone(true)
    } catch (err) {
      setMsg({ ok: false, text: err.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell>
      <div>
        <h1 className="text-2xl font-semibold">Reset password</h1>
        <p className="text-sm muted mt-1">Choose a new password.</p>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-4">
        {!token && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>Reset link is missing its token.</p>}

        <label className="flex flex-col gap-1.5">
          <span className="label">New password</span>
          <input required type="password" minLength={6} maxLength={72} value={pw}
            onChange={(e) => setPw(e.target.value)} className="field" placeholder="Minimum 6 characters" />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="label">Confirm new password</span>
          <input required type="password" minLength={6} maxLength={72} value={confirm}
            onChange={(e) => setConfirm(e.target.value)} className="field" />
        </label>

        {msg && (
          <p className="text-sm" style={{ color: msg.ok ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</p>
        )}

        {!done && (
          <button disabled={busy || !token} className="btn-primary w-full">
            {busy ? 'Saving...' : 'Update password'}
          </button>
        )}
      </form>

      <p className="text-sm text-center">
        <Link to="/login" className="font-medium text-brand-indigo hover:underline">
          {done ? 'Go to login' : 'Back to login'}
        </Link>
      </p>
    </AuthShell>
  )
}
