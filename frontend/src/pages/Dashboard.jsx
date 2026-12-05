import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch, getRiskSummary } from '../lib/api'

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
  paused: { label: 'Paused', dot: 'bg-gray-400', badge: 'bg-gray-200 text-gray-600' },
}

const RISK_STYLE = {
  low: 'bg-green-100 text-green-700',
  medium: 'bg-yellow-100 text-yellow-700',
  high: 'bg-red-100 text-red-700',
}

const METHODS = ['GET', 'POST', 'HEAD', 'PUT', 'DELETE']

function Stat({ label, value }) {
  return (
    <div>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="font-semibold">{value ?? '-'}</p>
    </div>
  )
}

function RiskBadge({ risk }) {
  if (!risk) return null
  if (!risk.ready) {
    return (
      <span className="text-xs font-medium px-2 py-1 rounded-full bg-gray-200 text-gray-600">
        Risk: Learning...
      </span>
    )
  }
  return (
    <span className={`text-xs font-medium px-2 py-1 rounded-full ${RISK_STYLE[risk.risk_level]}`}>
      Risk: {risk.risk_level} ({risk.risk_score})
    </span>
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

function EditForm({ api, onSave, onCancel }) {
  const [form, setForm] = useState({
    name: api.name,
    url: api.url,
    method: api.method,
    interval_seconds: api.interval_seconds,
  })
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      await onSave(api, { ...form, interval_seconds: Number(form.interval_seconds) })
    } catch (e) {
      setErr(e.message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 border-t pt-3 flex flex-wrap gap-3 items-end">
      <div className="flex flex-col">
        <label className="text-xs text-gray-500">Name</label>
        <input required value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="border rounded px-2 py-1" />
      </div>
      <div className="flex flex-col flex-1 min-w-48">
        <label className="text-xs text-gray-500">URL</label>
        <input required value={form.url}
          onChange={(e) => setForm({ ...form, url: e.target.value })}
          className="border rounded px-2 py-1" />
      </div>
      <div className="flex flex-col">
        <label className="text-xs text-gray-500">Method</label>
        <select value={form.method}
          onChange={(e) => setForm({ ...form, method: e.target.value })}
          className="border rounded px-2 py-1">
          {METHODS.map((m) => <option key={m}>{m}</option>)}
        </select>
      </div>
      <div className="flex flex-col w-24">
        <label className="text-xs text-gray-500">Interval (s)</label>
        <input type="number" min="10" required value={form.interval_seconds}
          onChange={(e) => setForm({ ...form, interval_seconds: e.target.value })}
          className="border rounded px-2 py-1" />
      </div>
      <div className="flex gap-2">
        <button disabled={busy} className="bg-blue-600 text-white px-3 py-1 rounded text-sm disabled:opacity-50">
          {busy ? 'Saving...' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} className="bg-gray-200 px-3 py-1 rounded text-sm">
          Cancel
        </button>
      </div>
      {err && <p className="text-red-600 text-sm w-full">{err}</p>}
    </form>
  )
}

function ApiCard({ api, metrics, risk, onDelete, onUpdate }) {
  const [editing, setEditing] = useState(false)
  const m = metrics?.['1h']
  const status = api.is_active ? getStatus(m) : 'paused'
  const s = STATUS_STYLE[status]

  async function save(a, patch) {
    await onUpdate(a, patch)
    setEditing(false)
  }

  return (
    <div className={`bg-white rounded-xl shadow p-4 ${api.is_active ? '' : 'opacity-75'}`}>
      <div className="flex items-center justify-between mb-1">
        <Link to={`/apis/${api.id}`} className="font-semibold text-lg hover:underline">
          {api.name}
        </Link>
        <span className={`flex items-center gap-2 text-xs font-medium px-2 py-1 rounded-full ${s.badge}`}>
          <span className={`w-2 h-2 rounded-full ${s.dot}`} />
          {s.label}
        </span>
      </div>
      <p className="text-sm text-gray-500 break-all mb-2">{api.url}</p>
      <div className="mb-3">
        {api.is_active && <RiskBadge risk={risk} />}
      </div>
      <div className="grid grid-cols-4 gap-2">
        <Stat label="Uptime" value={m?.uptime_percent != null ? `${m.uptime_percent}%` : null} />
        <Stat label="Avg" value={m?.avg_ms != null ? `${Math.round(m.avg_ms)} ms` : null} />
        <Stat label="P95" value={m?.p95_ms != null ? `${Math.round(m.p95_ms)} ms` : null} />
        <Stat label="Checks" value={m?.total_checks} />
      </div>
      <div className="mt-3 flex gap-4 text-xs">
        <button onClick={() => setEditing(!editing)} className="text-blue-600 hover:underline">
          Edit
        </button>
        <button
          onClick={() => onUpdate(api, { is_active: !api.is_active })}
          className="text-yellow-700 hover:underline"
        >
          {api.is_active ? 'Pause' : 'Resume'}
        </button>
        <button onClick={() => onDelete(api)} className="text-red-600 hover:underline">
          Delete
        </button>
      </div>
      {editing && <EditForm api={api} onSave={save} onCancel={() => setEditing(false)} />}
    </div>
  )
}

export default function Dashboard() {
  const [apis, setApis] = useState([])
  const [metrics, setMetrics] = useState({})
  const [risks, setRisks] = useState({})
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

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

  // risk badges: separate call, so a failure here never breaks the dashboard
  async function loadRisks() {
    try {
      setRisks(await getRiskSummary())
    } catch {
      // ignore
    }
  }

  async function remove(api) {
    if (!window.confirm(`Delete "${api.name}" and all its data?`)) return
    await apiFetch(`/apis/${api.id}`, { method: 'DELETE' })
    load()
  }

  // used for both Edit (name/url/...) and Pause/Resume (is_active)
  async function update(api, patch) {
    const res = await apiFetch(`/apis/${api.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) {
      throw new Error('Could not save: URL must start with http:// or https://, and interval must be at least 10 seconds')
    }
    await load()
  }

  async function togglePause(api, patch) {
    try {
      await update(api, patch)
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    load()
    loadRisks()
    const t1 = setInterval(load, 10000)
    const t2 = setInterval(loadRisks, 30000)
    return () => { clearInterval(t1); clearInterval(t2) }
  }, [])

  return (
    <div>
      <h1 className="text-3xl font-bold mb-6">Dashboard</h1>
      <AddApiForm onAdded={() => { load(); loadRisks() }} />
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
          <ApiCard
            key={a.id}
            api={a}
            metrics={metrics[a.id]}
            risk={risks[a.id]}
            onDelete={remove}
            onUpdate={(api, patch) =>
              'is_active' in patch ? togglePause(api, patch) : update(api, patch)
            }
          />
        ))}
      </div>
    </div>
  )
}