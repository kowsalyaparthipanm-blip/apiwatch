import { useState } from 'react'
import { Link } from 'react-router-dom'
import { updateEmail, changePassword, getRole } from '../lib/api'

function Msg({ m }) {
  if (!m) return null
  return (
    <p className={`mt-3 text-sm ${m.ok ? 'text-green-600' : 'text-red-600'}`}>{m.text}</p>
  )
}

export default function Profile() {
  const role = getRole()
  const [email, setEmail] = useState(localStorage.getItem('email') || '')
  const [emailPw, setEmailPw] = useState('')
  const [emailMsg, setEmailMsg] = useState(null)

  const [oldPw, setOldPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [pwMsg, setPwMsg] = useState(null)

  async function onEmail(e) {
    e.preventDefault()
    setEmailMsg(null)
    try {
      const u = await updateEmail(email, emailPw)
      localStorage.setItem('email', u.email)
      setEmail(u.email)
      setEmailPw('')
      setEmailMsg({ ok: true, text: 'Email updated.' })
    } catch (err) {
      setEmailMsg({ ok: false, text: err.message })
    }
  }

  async function onPassword(e) {
    e.preventDefault()
    setPwMsg(null)
    if (newPw !== confirmPw) {
      setPwMsg({ ok: false, text: 'New passwords do not match.' })
      return
    }
    try {
      await changePassword(oldPw, newPw)
      setOldPw(''); setNewPw(''); setConfirmPw('')
      setPwMsg({ ok: true, text: 'Password updated.' })
    } catch (err) {
      setPwMsg({ ok: false, text: err.message })
    }
  }

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <Link to="/" className="text-blue-600 hover:underline">← Back to dashboard</Link>
      <h1 className="text-3xl font-bold mt-2 mb-6">Profile</h1>

      <div className="bg-white rounded-xl shadow p-4 mb-6 max-w-lg">
        <p className="text-sm text-gray-500">Signed in as</p>
        <p className="font-semibold">
          {localStorage.getItem('email')}
          {role && <span className="ml-2 text-xs bg-gray-200 rounded px-2 py-0.5">{role}</span>}
        </p>
      </div>

      <form onSubmit={onEmail} className="bg-white rounded-xl shadow p-4 mb-6 max-w-lg">
        <h2 className="font-semibold mb-3">Change email</h2>
        <label className="block text-xs text-gray-500">New email</label>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
          className="border rounded px-2 py-1 w-full mb-3" />
        <label className="block text-xs text-gray-500">Current password</label>
        <input type="password" required minLength={6} value={emailPw}
          onChange={(e) => setEmailPw(e.target.value)}
          className="border rounded px-2 py-1 w-full mb-3" />
        <button className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm">Update email</button>
        <Msg m={emailMsg} />
      </form>

      <form onSubmit={onPassword} className="bg-white rounded-xl shadow p-4 max-w-lg">
        <h2 className="font-semibold mb-3">Change password</h2>
        <label className="block text-xs text-gray-500">Current password</label>
        <input type="password" required minLength={6} value={oldPw}
          onChange={(e) => setOldPw(e.target.value)}
          className="border rounded px-2 py-1 w-full mb-3" />
        <label className="block text-xs text-gray-500">New password</label>
        <input type="password" required minLength={6} maxLength={72} value={newPw}
          onChange={(e) => setNewPw(e.target.value)}
          className="border rounded px-2 py-1 w-full mb-3" />
        <label className="block text-xs text-gray-500">Confirm new password</label>
        <input type="password" required minLength={6} maxLength={72} value={confirmPw}
          onChange={(e) => setConfirmPw(e.target.value)}
          className="border rounded px-2 py-1 w-full mb-3" />
        <button className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm">Update password</button>
        <Msg m={pwMsg} />
      </form>
    </div>
  )
}