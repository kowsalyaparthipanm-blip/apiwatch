import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { resetPassword } from '../lib/api'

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
    <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-xl shadow p-8 w-full max-w-sm">
        <h1 className="text-2xl font-bold mb-1">Reset password</h1>
        <p className="text-gray-500 mb-6 text-sm">Choose a new password.</p>

        {!token && <p className="text-red-600 text-sm mb-3">Reset link is missing its token.</p>}

        <label className="text-xs text-gray-500">New password</label>
        <input required type="password" minLength={6} maxLength={72} value={pw}
          onChange={(e) => setPw(e.target.value)}
          className="border rounded px-3 py-2 w-full mb-4" placeholder="Minimum 6 characters" />

        <label className="text-xs text-gray-500">Confirm new password</label>
        <input required type="password" minLength={6} maxLength={72} value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="border rounded px-3 py-2 w-full mb-4" />

        {msg && (
          <p className={`text-sm mb-3 ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>{msg.text}</p>
        )}

        {!done && (
          <button disabled={busy || !token}
            className="bg-blue-600 text-white w-full py-2 rounded disabled:opacity-50">
            {busy ? 'Saving...' : 'Update password'}
          </button>
        )}

        <p className="text-sm text-center mt-4">
          <Link to="/login" className="text-blue-600 hover:underline">
            {done ? 'Go to login' : 'Back to login'}
          </Link>
        </p>
      </form>
    </div>
  )
}