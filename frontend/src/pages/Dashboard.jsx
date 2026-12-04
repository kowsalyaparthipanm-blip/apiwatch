import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiFetch, clearSession, getRole } from '../lib/api'

function getStatus(m) {
  if (!m || !m.total_checks) return 'nodata'
  if (m.uptime_percent < 90) return 'down'
  if (m.uptime_percent < 99 || m.avg_ms > 1500) return 'degraded'
  return 'up'
}

const STATUS_STYLE = {
  up: { label: 'Up', dot: 'bg-green-500', badge: 'bg-green-100 text-green-700' },
  degraded: { label: 'Degraded', dot: 'bg-yellow-500', badge: 'bg-yellow-100 text-yellow-700' },
  down: { label: 'Down', dot: 'bg-red-500', badge: 'bg-red-100 text-red-700' },
  nodata: { label: 'No data', dot: 'bg-gray-400', badge: 'bg-gray-200 text-gray-600' },
}

function Stat({ label, value }) {
  return (
    <div>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="font-semibold">{value ?? '-'}</p>
    </div>
  )
}

function AddApiForm({ onAdded }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [interval, setIntervalSec] = useState(30)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      const res = await apiFetch('/apis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url, method: 'GET', interval_seconds: Number(interval) }),
      })
      if (!res.ok) throw new Error('Invalid input: URL must start with http:// or https://, and interval must be at least 10 seconds')
      setName('')
      setUrl('')
      onAdded()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="bg-white rounded-xl shadow p-4 mb-6 flex flex-wrap gap-3 items-end">
      <div className="flex flex-col">
        <label className="text-xs text-gray-500">Name</label>
        <input required value={name} onChange={(e) => setName(e.target.value)}
          className="border rounded px-2 py-1" placeholder="My API" />
      </div>
      <div className="flex flex-col flex-1 min-w-64">
        <label className="text-xs text-gray-500">URL</label>
        <input required value={url} onChange={(e) => setUrl(e.target.value)}
          className="border rounded px-2 py-1" placeholder="https://example.com/health" />
      </div>
      <div className="flex flex-col w-28">
        <label className="text-xs text-gray-500">Interval (sec)</label>
        <input type="number" min="10" value={interval} onChange={(e) => setIntervalSec(e.target.value)}
          className="border rounded px-2 py-1" />
      </div>
      <button disabled={busy} className="bg-blue-600 text-white px-4 py-1.5 rounded disabled:opacity-50">
        {busy ? 'Adding...' : 'Add API'}
      </button>
      {err && <p className="text-red-600 text-sm w-full">{err}</p>}
    </form>
  )
}

function ApiCard({ api, metrics, onDelete }) {
  const m = metrics?.['1h']
  const status = getStatus(m)
  const s = STATUS_STYLE[status]
  return (
    <div className="bg-white rounded-xl shadow p-4">
      <div className="flex items-center justify-between mb-1">
        <Link to={`/apis/${api.id}`} className="font-semibold text-lg hover:underline">
          {api.name}
        </Link>
        <span className={`flex items-center gap-2 text-xs font-medium px-2 py-1 rounded-full ${s.badge}`}>
          <span className={`w-2 h-2 rounded-full ${s.dot}`} />
          {s.label}
        </span>
      </div>
      <p className="text-sm text-gray-500 break-all mb-4">{api.url}</p>
      <div className="grid grid-cols-4 gap-2">
        <Stat label="Uptime" value={m?.uptime_percent != null ? `${m.uptime_percent}%` : null} />
        <Stat label="Avg" value={m?.avg_ms != null ? `${Math.round(m.avg_ms)} ms` : null} />
        <Stat label="P95" value={m?.p95_ms != null ? `${Math.round(m.p95_ms)} ms` : null} />
        <Stat label="Checks" value={m?.total_checks} />
      </div>
      <button onClick={() => onDelete(api)} className="mt-3 text-xs text-red-600 hover:underline">
        Delete
      </button>
    </div>
  )
}

export default function Dashboard() {
  const [apis, setApis] = useState([])
  const [metrics, setMetrics] = useState({})
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()
  const email = localStorage.getItem('email')
  const role = getRole()

  function logout() {
    clearSession()
    navigate('/login')
  }

  async function load() {
    try {
      const list = await apiFetch('/apis').then((r) => r.json())
      if (!Array.isArray(list)) return
      setApis(list)
      const entries = await Promise.all(
        list.map(async (a) => [a.id, await apiFetch(`/apis/${a.id}/metrics`).then((r) => r.json())])
      )
      setMetrics(Object.fromEntries(entries))
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function remove(api) {
    if (!window.confirm(`Delete "${api.name}" and all its data?`)) return
    await apiFetch(`/apis/${api.id}`, { method: 'DELETE' })
    load()
  }

  useEffect(() => {
    load()
    const id = setInterval(load, 10000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-3xl font-bold">APIWatch Dashboard</h1>
        <div className="text-sm text-gray-600">
          {role === 'admin' && (
            <Link to="/admin" className="mr-3 text-blue-600 hover:underline">Admin Panel</Link>
          )}
          {email}
          {role && <span className="ml-2 text-xs bg-gray-200 rounded px-2 py-0.5">{role}</span>}
          <button onClick={logout} className="ml-3 text-red-600 hover:underline">Logout</button>
        </div>
      </div>
      <AddApiForm onAdded={load} />
      {error && <p className="text-red-600 mb-4">Error: {error}</p>}
      {loading && (
        <div className="flex items-center gap-3 text-gray-500 mb-4">
          <span className="w-4 h-4 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
          Loading your APIs...
        </div>
      )}
      {!loading && apis.length === 0 && !error && (
        <p className="text-gray-500">No APIs yet. Add your first API above.</p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {apis.map((a) => (
          <ApiCard key={a.id} api={a} metrics={metrics[a.id]} onDelete={remove} />
        ))}
      </div>
    </div>
  )
}