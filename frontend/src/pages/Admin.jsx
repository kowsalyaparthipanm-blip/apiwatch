import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch } from '../lib/api'

function RoleBadge({ role }) {
  const style =
    role === 'admin'
      ? 'bg-purple-100 text-purple-700'
      : 'bg-gray-200 text-gray-700'
  return (
    <span className={`text-xs font-medium px-2 py-1 rounded-full ${style}`}>
      {role}
    </span>
  )
}

export default function Admin() {
  const [users, setUsers] = useState([])
  const [apis, setApis] = useState([])
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const me = localStorage.getItem('email')

  async function load() {
    try {
      const [u, a] = await Promise.all([
        apiFetch('/admin/users').then((r) => r.json()),
        apiFetch('/admin/apis').then((r) => r.json()),
      ])
      if (Array.isArray(u)) setUsers(u)
      else setError(u.detail || 'Could not load users')
      if (Array.isArray(a)) setApis(a)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function changeRole(u, role) {
    setError(null)
    const res = await apiFetch(`/admin/users/${u.id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    })
    if (!res.ok) setError((await res.json()).detail)
    load()
  }

  async function removeUser(u) {
    if (!window.confirm(`Delete ${u.email}, their ${u.api_count} APIs and all check data?`)) return
    setError(null)
    const res = await apiFetch(`/admin/users/${u.id}`, { method: 'DELETE' })
    if (!res.ok) setError((await res.json()).detail)
    load()
  }

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <Link to="/" className="text-blue-600 hover:underline">← Back to dashboard</Link>
      <h1 className="text-3xl font-bold mt-2 mb-6">Admin Panel</h1>
      {error && <p className="text-red-600 mb-4">{error}</p>}
      {loading && <p className="text-gray-500 mb-4">Loading...</p>}

      <div className="bg-white rounded-xl shadow p-4 mb-6 overflow-x-auto">
        <h2 className="font-semibold mb-3">Users ({users.length})</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="py-1">Email</th><th>Role</th><th>APIs</th><th>Joined</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const isMe = u.email === me
              return (
                <tr key={u.id} className="border-t">
                  <td className="py-2">{u.email}{isMe && <span className="text-gray-400"> (you)</span>}</td>
                  <td><RoleBadge role={u.role} /></td>
                  <td>{u.api_count}</td>
                  <td>{u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'}</td>
                  <td>
                    {!isMe && (
                      <div className="flex gap-3">
                        <button
                          onClick={() => changeRole(u, u.role === 'admin' ? 'user' : 'admin')}
                          className="text-blue-600 hover:underline">
                          {u.role === 'admin' ? 'Make user' : 'Make admin'}
                        </button>
                        <button onClick={() => removeUser(u)} className="text-red-600 hover:underline">
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <h2 className="font-semibold mb-3">All monitored APIs ({apis.length})</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="py-1">Name</th><th>URL</th><th>Owner</th><th>Interval</th>
            </tr>
          </thead>
          <tbody>
            {apis.map((a) => (
              <tr key={a.id} className="border-t">
                <td className="py-2">
                  <Link to={`/apis/${a.id}`} className="text-blue-600 hover:underline">{a.name}</Link>
                </td>
                <td className="break-all">{a.url}</td>
                <td>{a.owner ?? '-'}</td>
                <td>{a.interval_seconds}s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}