import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  apiFetch, getAllIncidents, getAllRules, updateApi, deleteApi, setUserQuota,
} from '../lib/api'
import AdminOverview from './AdminOverview'
import AdminSidebar, { ADMIN_SECTIONS } from '../components/AdminSidebar'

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

const fmt = (d) => (d ? new Date(d).toLocaleString() : '-')

function initialSection() {
  const h = window.location.hash.replace('#', '')
  return ADMIN_SECTIONS.some((s) => s.key === h) ? h : 'overview'
}

export default function Admin() {
  const [section, setSection] = useState(initialSection)
  const [users, setUsers] = useState([])
  const [apis, setApis] = useState([])
  const [rules, setRules] = useState([])
  const [incidents, setIncidents] = useState([])
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const me = localStorage.getItem('email')

  function select(key) {
    setSection(key)
    window.history.replaceState(null, '', `#${key}`)
  }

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

  async function loadAlerts() {
    try {
      const [r, i] = await Promise.all([getAllRules(), getAllIncidents()])
      setRules(r)
      setIncidents(i)
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    load()
    loadAlerts()
    const t = setInterval(loadAlerts, 10000)
    return () => clearInterval(t)
  }, [])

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
    loadAlerts()
  }

  async function changeQuota(u) {
    const v = window.prompt(`API quota for ${u.email}`, u.api_quota)
    if (v === null) return
    setError(null)
    try {
      await setUserQuota(u.id, Number(v))
      load()
    } catch (e) {
      setError(e.message)
    }
  }

  async function toggleApi(a) {
    setError(null)
    try {
      await updateApi(a.id, { is_active: !a.is_active })
      load()
    } catch (e) {
      setError(e.message)
    }
  }

  async function editApi(a) {
    const name = window.prompt('API name', a.name)
    if (name === null) return
    const url = window.prompt('API URL', a.url)
    if (url === null) return
    const interval = window.prompt('Interval (seconds, min 10)', a.interval_seconds)
    if (interval === null) return
    setError(null)
    try {
      await updateApi(a.id, { name, url, interval_seconds: Number(interval) })
      load()
    } catch (e) {
      setError(e.message)
    }
  }

  async function removeApi(a) {
    if (!window.confirm(`Delete "${a.name}" and all its data?`)) return
    setError(null)
    try {
      await deleteApi(a.id)
      load()
      loadAlerts()
    } catch (e) {
      setError(e.message)
    }
  }

  // api_id -> {name, owner}
  const apiMap = Object.fromEntries(apis.map((a) => [a.id, a]))
  const openCount = incidents.filter((i) => i.status === 'open').length
  const title = ADMIN_SECTIONS.find((s) => s.key === section)?.label

  return (
    <div>
      <h1 className="text-3xl font-bold mb-6">Admin Panel</h1>
      {error && <p className="text-red-600 mb-4">{error}</p>}
      {loading && <p className="text-gray-500 mb-4">Loading...</p>}

      <div className="flex flex-row gap-6 items-start">
        <AdminSidebar active={section} onSelect={select} openIncidents={openCount} />

        <div className="flex-1 min-w-0">
          <h2 className="text-xl font-semibold mb-4">{title}</h2>

          {section === 'overview' && <AdminOverview />}

          {section === 'users' && (
            <div className="bg-white rounded-xl shadow p-4 overflow-x-auto">
              <h3 className="font-semibold mb-3">Users ({users.length})</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500">
                    <th className="py-1">Email</th><th>Role</th><th>APIs / quota</th><th>Joined</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isMe = u.email === me
                    return (
                      <tr key={u.id} className="border-t">
                        <td className="py-2">{u.email}{isMe && <span className="text-gray-400"> (you)</span>}</td>
                        <td><RoleBadge role={u.role} /></td>
                        <td>
                          {u.api_count} / {u.role === 'admin' ? '∞' : u.api_quota}
                          {u.role !== 'admin' && (
                            <button
                              onClick={() => changeQuota(u)}
                              className="ml-2 text-xs text-blue-600 hover:underline"
                            >
                              change
                            </button>
                          )}
                        </td>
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
          )}

          {section === 'apis' && (
            <div className="bg-white rounded-xl shadow p-4 overflow-x-auto">
              <h3 className="font-semibold mb-3">All monitored APIs ({apis.length})</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500">
                    <th className="py-1">Name</th><th>URL</th><th>Owner</th><th>Interval</th>
                    <th>Status</th><th>Actions</th>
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
                      <td>
                        <span
                          className={`px-2 py-0.5 rounded text-xs ${
                            a.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'
                          }`}
                        >
                          {a.is_active ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td>
                        <div className="flex gap-3 text-xs">
                          <button onClick={() => editApi(a)} className="text-blue-600 hover:underline">
                            Edit
                          </button>
                          <button onClick={() => toggleApi(a)} className="text-yellow-700 hover:underline">
                            {a.is_active ? 'Pause' : 'Resume'}
                          </button>
                          <button onClick={() => removeApi(a)} className="text-red-600 hover:underline">
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {section === 'incidents' && (
            <div className="bg-white rounded-xl shadow p-4 overflow-x-auto">
              <div className="flex items-center gap-3 mb-3">
                <h3 className="font-semibold">Incidents ({incidents.length})</h3>
                {openCount > 0 && (
                  <span className="text-xs font-medium px-2 py-1 rounded-full bg-red-100 text-red-700">
                    {openCount} open
                  </span>
                )}
              </div>
              {incidents.length === 0 ? (
                <p className="text-sm text-gray-500">No incidents. All good. 👍</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500">
                      <th className="py-1">Status</th><th>API</th><th>Owner</th>
                      <th>Reason</th><th>Started</th><th>Resolved</th>
                    </tr>
                  </thead>
                  <tbody>
                    {incidents.map((i) => {
                      const a = apiMap[i.api_id]
                      return (
                        <tr key={i.id} className="border-t">
                          <td className="py-2">
                            <span
                              className={`px-2 py-0.5 rounded text-xs ${
                                i.status === 'open'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-green-100 text-green-700'
                              }`}
                            >
                              {i.status}
                            </span>
                          </td>
                          <td>
                            <Link to={`/apis/${i.api_id}`} className="text-blue-600 hover:underline">
                              {a?.name ?? `API #${i.api_id}`}
                            </Link>
                          </td>
                          <td>{a?.owner ?? '-'}</td>
                          <td>{i.reason}</td>
                          <td>{fmt(i.started_at)}</td>
                          <td>{fmt(i.resolved_at)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {section === 'rules' && (
            <div className="bg-white rounded-xl shadow p-4 overflow-x-auto">
              <h3 className="font-semibold mb-3">Alert rules ({rules.length})</h3>
              {rules.length === 0 ? (
                <p className="text-sm text-gray-500">No rules.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500">
                      <th className="py-1">API</th><th>Owner</th><th>Rule</th><th>Email</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.map((r) => (
                      <tr key={r.id} className="border-t">
                        <td className="py-2">
                          <Link to={`/apis/${r.api_id}`} className="text-blue-600 hover:underline">
                            {r.api_name}
                          </Link>
                        </td>
                        <td>{r.owner}</td>
                        <td>
                          {r.rule_type === 'down'
                            ? `Down: ${r.consecutive} failures in a row`
                            : `Slow: > ${r.threshold_ms} ms, ${r.consecutive} checks in a row`}
                        </td>
                        <td>{r.email_enabled ? 'On' : 'Off'}</td>
                        <td>
                          <span
                            className={`px-2 py-0.5 rounded text-xs ${
                              r.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'
                            }`}
                          >
                            {r.is_active ? 'Active' : 'Paused'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}