import { useState } from 'react'
import { Link } from 'react-router-dom'
import { forgotPassword } from '../lib/api'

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
    <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-xl shadow p-8 w-full max-w-sm">
        <h1 className="text-2xl font-bold mb-1">Forgot password</h1>
        <p className="text-gray-500 mb-6 text-sm">
          Enter your email and we will send you a reset link.
        </p>

        <label className="text-xs text-gray-500">Email</label>
        <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          className="border rounded px-3 py-2 w-full mb-4" placeholder="you@example.com" />

        {msg && (
          <p className={`text-sm mb-3 ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>{msg.text}</p>
        )}

        <button disabled={busy} className="bg-blue-600 text-white w-full py-2 rounded disabled:opacity-50">
          {busy ? 'Sending...' : 'Send reset link'}
        </button>

        <p className="text-sm text-center mt-4">
          <Link to="/login" className="text-blue-600 hover:underline">Back to login</Link>
        </p>
      </form>
    </div>
  )
}