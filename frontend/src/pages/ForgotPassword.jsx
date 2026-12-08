import { useState } from 'react'
import { Link } from 'react-router-dom'
import { forgotPassword } from '../lib/api'
import AuthShell from '../components/AuthShell'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const r = await forgotPassword(email)
      setMsg({ ok: true, text: r.detail })
    } catch (err) {
      setMsg({ ok: false, text: err.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell>
      <div>
        <h1 className="text-2xl font-semibold">Forgot password</h1>
        <p className="text-sm muted mt-1">Enter your email and we will send you a reset link.</p>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="label">Email</span>
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            className="field" placeholder="you@example.com" />
        </label>

        {msg && (
          <p className="text-sm" style={{ color: msg.ok ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</p>
        )}

        <button disabled={busy} className="btn-primary w-full">
          {busy ? 'Sending...' : 'Send reset link'}
        </button>
      </form>

      <p className="text-sm text-center">
        <Link to="/login" className="font-medium text-brand-indigo hover:underline">Back to login</Link>
      </p>
    </AuthShell>
  )
}
