import { useEffect, useState } from 'react'
import { describeTarget } from '../lib/target'
import { Link } from 'react-router-dom'
import AddApiForm from '../components/AddApiForm'
import { sslInfo } from '../lib/ssl'
import { apiFetch, getRiskSummary, getQuota } from '../lib/api'

const ACCENTS = ['indigo', 'pink', 'teal', 'amber']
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

// Read-only card: editing, pausing and deleting are admin-only
function ApiCard({ api, metrics, risk, accent }) {
  const m = metrics?.['1h']
  const ssl = sslInfo(api)
  const showSsl = ssl && (ssl.days == null || ssl.days <= 30)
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
        <p className="mono text-xs muted break-all">{describeTarget(api)}</p>
        <div className="flex flex-wrap gap-2">
          {api.group_name && <span className="pill pill-plain">{api.group_name}</span>}
          {api.is_active && <RiskBadge risk={risk} />}
          {showSsl && <span className={`pill ${ssl.pill}`} title={ssl.title}>{ssl.label}</span>}
        </div>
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
  const [q, setQ] = useState('')
  const [group, setGroup] = useState('all')       // 'all' | '__none' | a group name
  const [sortBy, setSortBy] = useState('name')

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

  const groups = [...new Set(apis.map((a) => a.group_name).filter(Boolean))].sort()
  const needle = q.trim().toLowerCase()
  const RANK = { down: 0, degraded: 1, nodata: 2, up: 3, paused: 4 }
  const statusOf = (a) => (a.is_active ? getStatus(metrics[a.id]?.['1h']) : 'paused')
  const visible = apis
    .filter((a) => group === 'all' || (group === '__none' ? !a.group_name : a.group_name === group))
    .filter((a) => !needle || a.name.toLowerCase().includes(needle) || a.url.toLowerCase().includes(needle))
    .sort((a, b) => {
      if (sortBy === 'status') return RANK[statusOf(a)] - RANK[statusOf(b)] || a.name.localeCompare(b.name)
      if (sortBy === 'uptime') {
        const up = (x) => metrics[x.id]?.['1h']?.uptime_percent ?? 101
        return up(a) - up(b) || a.name.localeCompare(b.name)
      }
      return a.name.localeCompare(b.name)
    })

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

      <AddApiForm groups={groups} onAdded={() => { load(); loadRisks(); loadQuota() }} />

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

      {apis.length >= 2 && (
        <section className="flex flex-wrap items-center gap-3" aria-label="Find and sort APIs">
          <input type="search" className="field" style={{ maxWidth: 260 }} placeholder="Search name or URL"
            aria-label="Search APIs" value={q} onChange={(e) => setQ(e.target.value)} />
          {groups.length > 0 && (
            <select className="field" style={{ width: 'auto' }} aria-label="Filter by group" value={group}
              onChange={(e) => setGroup(e.target.value)}>
              <option value="all">All groups</option>
              {groups.map((g) => <option key={g} value={g}>{g}</option>)}
              <option value="__none">No group</option>
            </select>
          )}
          <select className="field" style={{ width: 'auto' }} aria-label="Sort APIs" value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}>
            <option value="name">Sort: name</option>
            <option value="status">Sort: worst status first</option>
            <option value="uptime">Sort: lowest uptime first</option>
          </select>
          <span className="text-xs muted">{visible.length} of {apis.length}</span>
        </section>
      )}
      {apis.length > 0 && visible.length === 0 && <p className="text-sm muted">No APIs match your search.</p>}

      <section className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {visible.map((a) => (
          <ApiCard key={a.id} api={a} metrics={metrics[a.id]} risk={risks[a.id]}
            accent={ACCENTS[apis.findIndex((x) => x.id === a.id) % 4]} />
        ))}
      </section>
    </div>
  )
}
