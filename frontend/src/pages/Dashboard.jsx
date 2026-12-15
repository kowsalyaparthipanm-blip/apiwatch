import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch, getRiskSummary, getQuota } from '../lib/api'

const ACCENTS = ['indigo', 'pink', 'teal', 'amber']
const INTERVALS = [
  { value: 30, label: '30s' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
]

function getStatus(m) {
  if (!m || !m.total_checks) return 'nodata'
  if (m.uptime_percent < 90) return 'down'
  if (m.uptime_percent < 99 || m.avg_ms > 1500) return 'degraded'
  return 'up'
}

const STATUS = {
  up: { label: 'Up', pill: 'pill-ok' },
  degraded: { label: 'Degraded', pill: 'pill-warn' },
  down: { label: 'Down', pill: 'pill-err' },
  nodata: { label: 'No data', pill: 'pill-paused' },
  paused: { label: 'Paused', pill: 'pill-paused' },
}

const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }

function Stat({ label, value }) {
  return (
    <div>
      <p className="text-xs font-medium muted">{label}</p>
      <p className="mono text-[13px] font-medium">{value ?? '-'}</p>
    </div>
  )
}

function RiskBadge({ risk }) {
  if (!risk) return null
  if (!risk.ready) return <span className="pill pill-paused">Risk: Learning...</span>
  return (
    <span className={`pill ${RISK_PILL[risk.risk_level]}`}>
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
      if (!res.ok) {
        let msg = 'Invalid input: URL must start with http:// or https://'
        try {
          const d = await res.json()
          if (typeof d.detail === 'string') msg = d.detail // e.g. quota reached
        } catch {
          // keep default message
        }
        throw new Error(msg)
      }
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
    <section className="card card-indigo">
      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <label className="md:col-span-3 flex flex-col gap-1">
          <span className="label">Name</span>
          <input required value={name} onChange={(e) => setName(e.target.value)}
            className="field" placeholder="e.g. Checkout API" />
        </label>
        <label className="md:col-span-5 flex flex-col gap-1">
          <span className="label">URL</span>
          <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)}
            className="field mono" placeholder="https://api.example.com/health" />
        </label>
        <label className="md:col-span-2 flex flex-col gap-1">
          <span className="label">Interval</span>
          <select value={interval} onChange={(e) => setIntervalSec(e.target.value)} className="field">
            {INTERVALS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <div className="md:col-span-2">
          <button disabled={busy} className="btn-primary w-full">{busy ? 'Adding...' : 'Add API'}</button>
        </div>
        {err && <p className="md:col-span-12 text-sm" style={{ color: 'var(--err-fg)' }}>{err}</p>}
      </form>
    </section>
  )
}

// Read-only card: editing, pausing and deleting are admin-only
function ApiCard({ api, metrics, risk, accent }) {
  const m = metrics?.['1h']
  const status = api.is_active ? getStatus(m) : 'paused'
  const s = STATUS[status]

  return (
    <Link
      to={`/apis/${api.id}`}
      className={`card card-${accent} card-link flex flex-col gap-4 ${api.is_active ? '' : 'opacity-75'}`}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{api.name}</h2>
          <span className={`pill ${s.pill}`}>{s.label}</span>
        </div>
        <p className="mono text-xs muted break-all">{api.url}</p>
        <div>{api.is_active && <RiskBadge risk={risk} />}</div>
      </div>
      <div className="grid grid-cols-4 gap-2 pt-3" style={{ borderTop: '1px solid var(--outline-variant)' }}>
        <Stat label="Uptime" value={m?.uptime_percent != null ? `${m.uptime_percent}%` : null} />
        <Stat label="Avg" value={m?.avg_ms != null ? `${Math.round(m.avg_ms)}ms` : null} />
        <Stat label="P95" value={m?.p95_ms != null ? `${Math.round(m.p95_ms)}ms` : null} />
        <Stat label="Checks" value={m?.total_checks?.toLocaleString()} />
      </div>
    </Link>
  )
}

export default function Dashboard() {
  const [apis, setApis] = useState([])
  const [metrics, setMetrics] = useState({})
  const [risks, setRisks] = useState({})
  const [quota, setQuota] = useState(null)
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

  // risk badges + quota: separate calls, so a failure here never breaks the dashboard
  async function loadRisks() {
    try { setRisks(await getRiskSummary()) } catch { /* ignore */ }
  }
  async function loadQuota() {
    try { setQuota(await getQuota()) } catch { /* ignore */ }
  }

  useEffect(() => {
    load()
    loadRisks()
    loadQuota()
    const t1 = setInterval(load, 10000)
    const t2 = setInterval(loadRisks, 30000)
    return () => { clearInterval(t1); clearInterval(t2) }
  }, [])

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">API Management</h1>
          <p className="text-[13px] muted">
            Add APIs to monitor. Click a card for response-time charts, AI risk insights and alert rules.
            Editing, pausing and deleting an API is done by your admin.
          </p>
        </div>
        {quota && quota.quota != null && (
          <span className="pill pill-plain text-sm" style={{ padding: '6px 14px' }}>
            APIs used: <b className="mono">{quota.used} / {quota.quota}</b>
            {quota.used >= quota.quota && (
              <Link to="/quota" className="underline font-semibold" style={{ color: 'var(--info-fg)' }}>
                Request more
              </Link>
            )}
          </span>
        )}
      </section>

      <AddApiForm onAdded={() => { load(); loadRisks(); loadQuota() }} />

      {error && <p style={{ color: 'var(--err-fg)' }}>Error: {error}</p>}
      {loading && (
        <div className="flex items-center gap-3 muted">
          <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
          Loading your APIs...
        </div>
      )}
      {!loading && apis.length === 0 && !error && (
        <p className="muted">No APIs yet. Add your first API above.</p>
      )}

      <section className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {apis.map((a, i) => (
          <ApiCard key={a.id} api={a} metrics={metrics[a.id]} risk={risks[a.id]} accent={ACCENTS[i % 4]} />
        ))}
      </section>
    </div>
  )
}
