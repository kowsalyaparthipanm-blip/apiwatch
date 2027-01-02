import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  apiFetch, getQuota, getRiskSummary, getAllIncidents, getIncidentStats,
} from '../lib/api'
import { getStatus, STATUS, RISK_PILL } from '../lib/apiStatus'
import { fmtDuration, timeAgo } from '../lib/format'
import AttentionCard from '../components/AttentionCard'
import OnboardingCard from '../components/OnboardingCard'

function Metric({ label, value, note, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function UserOverview() {
  const [apis, setApis] = useState(null)
  const [metrics, setMetrics] = useState({})
  const [risks, setRisks] = useState({})
  const [quota, setQuota] = useState(null)
  const [incidents, setIncidents] = useState([])
  const [stats, setStats] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const list = await apiFetch('/apis').then((r) => r.json())
        if (!alive || !Array.isArray(list)) return
        const entries = await Promise.all(
          list.map(async (a) => [a.id, await apiFetch(`/apis/${a.id}/metrics`).then((r) => r.json())]),
        )
        if (!alive) return
        setApis(list)
        setMetrics(Object.fromEntries(entries))
        setError(null)
      } catch (e) { if (alive) setError(e.message) }
      // the rest are separate calls, so one failing never empties the page
      getRiskSummary().then((d) => alive && setRisks(d || {})).catch(() => {})
      getQuota().then((d) => alive && setQuota(d)).catch(() => {})
      getAllIncidents().then((d) => alive && setIncidents(Array.isArray(d) ? d : [])).catch(() => {})
      getIncidentStats(168).then((d) => alive && setStats(d)).catch(() => {})
    }
    load()
    const t = setInterval(load, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const rows = (apis || []).map((a) => {
    const m = metrics[a.id]?.['1h']
    const status = a.is_active ? getStatus(m) : 'paused'
    return { api: a, m, status, risk: risks[a.id] }
  }).sort((x, y) => STATUS[x.status].rank - STATUS[y.status].rank)

  const attention = rows.filter((r) => r.status === 'down' || r.status === 'degraded').length
  const highRisk = rows.filter((r) => r.risk?.ready && r.risk.risk_level === 'high').length
  const openNow = stats?.open_now ?? incidents.filter((i) => i.status === 'open').length

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
          <p className="text-[13px] muted">How your APIs are doing right now.</p>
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

      <OnboardingCard />

      <AttentionCard />

      {error && <p style={{ color: 'var(--err-fg)' }}>Error: {error}</p>}
      {!apis && !error && <p className="muted">Loading...</p>}

      {apis && (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
            <Metric label="Monitored APIs" value={apis.length} accent="indigo"
              note={quota?.quota != null ? `${quota.quota - quota.used} slot(s) left` : 'Add more in API Management'} />
            <Metric label="Need attention" value={attention} accent="pink"
              color={attention ? 'var(--err-fg)' : undefined} note="Down or degraded in the last hour" />
            <Metric label="Open incidents" value={openNow} accent="amber"
              color={openNow ? 'var(--err-fg)' : undefined} note="Not resolved yet" />
            <Metric label="High downtime risk" value={highRisk} accent="teal"
              color={highRisk ? 'var(--err-fg)' : undefined} note="From the AI forecast" />
          </section>

          <section className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
            <article className="card card-indigo overflow-hidden xl:col-span-3" style={{ padding: 0 }}>
              <header className="p-4 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--outline-variant)' }}>
                <div>
                  <h2 className="font-semibold">API health</h2>
                  <p className="text-xs muted">Worst first. Click an API for charts and alert rules.</p>
                </div>
                <Link to="/apis" className="text-xs font-medium text-brand-indigo hover:underline">Manage</Link>
              </header>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>API</th><th>Status</th><th>Uptime (1h)</th><th>Avg</th><th>Risk</th></tr></thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr><td colSpan={5} className="text-sm muted">
                        No APIs yet. <Link to="/apis" className="underline">Add your first API</Link>.
                      </td></tr>
                    )}
                    {rows.map(({ api, m, status, risk }) => (
                      <tr key={api.id}>
                        <td><Link to={`/apis/${api.id}`} className="font-medium text-brand-indigo hover:underline">{api.name}</Link></td>
                        <td><span className={`pill ${STATUS[status].pill}`}>{STATUS[status].label}</span></td>
                        <td className="mono text-xs">{m?.uptime_percent != null ? `${m.uptime_percent}%` : '-'}</td>
                        <td className="mono text-xs">{m?.avg_ms != null ? `${Math.round(m.avg_ms)}ms` : '-'}</td>
                        <td>
                          {!api.is_active ? <span className="text-xs muted">-</span>
                            : !risk?.ready ? <span className="pill pill-paused">Learning</span>
                            : <span className={`pill ${RISK_PILL[risk.risk_level]}`}>{risk.risk_level} ({risk.risk_score})</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>

            <article className="card card-pink flex flex-col gap-3 xl:col-span-2" style={{ padding: 24 }}>
              <header className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Recent incidents</h2>
                <Link to="/incidents" className="text-xs font-medium text-brand-indigo hover:underline">View all</Link>
              </header>
              {incidents.length === 0 ? (
                <p className="text-sm muted">No incidents. Everything has been quiet.</p>
              ) : (
                <ul className="flex flex-col">
                  {incidents.slice(0, 5).map((i) => (
                    <li key={i.id} className="flex flex-col gap-1 py-2" style={{ borderTop: '1px solid var(--outline-variant)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium truncate">{i.api_name}</span>
                        <span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span>
                      </div>
                      <span className="text-xs muted truncate">{i.reason}</span>
                      <span className="text-xs muted">
                        {timeAgo(i.started_at)}
                        {i.duration_seconds != null ? `, ${i.status === 'open' ? 'ongoing' : 'lasted'} ${fmtDuration(i.duration_seconds)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>
        </>
      )}
    </div>
  )
}
