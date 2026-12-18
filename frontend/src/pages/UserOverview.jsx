import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getQuota, getRiskSummary, getAllIncidents, getIncidentStats } from '../lib/api'
import { loadApisWithMetrics } from '../lib/userApi'
import { getStatus, STATUS, RISK_PILL, statusRank, timeAgo, ms } from '../lib/status'
import { fmtDuration } from '../lib/format'

function StatCard({ label, value, hint, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col justify-between gap-2`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      {hint && <span className="text-xs muted">{hint}</span>}
    </article>
  )
}

export default function UserOverview() {
  const [apis, setApis] = useState([])
  const [risks, setRisks] = useState({})
  const [quota, setQuota] = useState(null)
  const [incidents, setIncidents] = useState([])
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  async function load() {
    try {
      const [list, inc, st] = await Promise.all([
        loadApisWithMetrics(), getAllIncidents(), getIncidentStats(168),
      ])
      setApis(list)
      setIncidents(inc)
      setStats(st)
      setError(null)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
    // quota and risk are extras: a failure there must not break the page
    getQuota().then(setQuota).catch(() => {})
    getRiskSummary().then(setRisks).catch(() => {})
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  const rows = apis.map((a) => ({
    ...a,
    status: a.is_active ? getStatus(a.metrics?.['1h']) : 'paused',
    risk: risks[a.id],
  }))
  const active = rows.filter((r) => r.is_active)
  const count = (s) => rows.filter((r) => r.status === s).length
  const attention = rows
    .filter((r) => r.status === 'down' || r.status === 'degraded' || (r.risk?.ready && r.risk.risk_level !== 'low'))
    .sort((x, y) => statusRank(x.status) - statusRank(y.status) || (y.risk?.risk_score ?? 0) - (x.risk?.risk_score ?? 0))

  // 24h uptime across all APIs, weighted by number of checks
  const checks = active.reduce((n, r) => n + (r.metrics?.['24h']?.total_checks ?? 0), 0)
  const okChecks = active.reduce((n, r) => {
    const m = r.metrics?.['24h']
    return n + (m?.total_checks ? (m.uptime_percent / 100) * m.total_checks : 0)
  }, 0)
  const uptime24 = checks ? Math.round((okChecks / checks) * 10000) / 100 : null
  const openIncidents = incidents.filter((i) => i.status === 'open').length
  const email = localStorage.getItem('email')

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
          <p className="text-[13px] muted">How your APIs are doing right now{email ? `, ${email}` : ''}.</p>
        </div>
        {quota && quota.quota != null && (
          <span className="pill pill-plain text-sm" style={{ padding: '6px 14px' }}>
            APIs used: <b className="mono">{quota.used} / {quota.quota}</b>
          </span>
        )}
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>Error: {error}</p>}
      {loading && <p className="muted">Loading...</p>}

      {!loading && apis.length === 0 && !error ? (
        <article className="card card-indigo flex flex-col items-start gap-3">
          <h2 className="font-semibold">Add your first API</h2>
          <p className="text-sm muted">
            Nothing is being monitored yet. Add an API and checks start within seconds.
          </p>
          <Link to="/apis" className="btn-primary">Add an API</Link>
        </article>
      ) : (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
            <StatCard label="Healthy APIs" accent="teal"
              value={`${count('up')} / ${active.length}`}
              color={active.length && count('up') === active.length ? 'var(--ok-fg)' : undefined}
              hint={rows.length - active.length > 0 ? `${rows.length - active.length} paused` : null} />
            <StatCard label="Need attention" accent="amber"
              value={count('down') + count('degraded')}
              color={count('down') + count('degraded') > 0 ? 'var(--warn-fg)' : undefined}
              hint={count('down') > 0 ? `${count('down')} down` : null} />
            <StatCard label="Open incidents" accent="pink" value={openIncidents}
              color={openIncidents > 0 ? 'var(--err-fg)' : 'var(--ok-fg)'}
              hint={stats ? `${stats.total_in_window} in the last 7 days` : null} />
            <StatCard label="Uptime (24h)" accent="indigo" value={uptime24 == null ? '-' : `${uptime24}%`}
              hint={stats?.mttr_seconds != null ? `Average fix time ${fmtDuration(stats.mttr_seconds)}` : null} />
          </section>

          <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            <article className="card card-amber overflow-hidden" style={{ padding: 0 }}>
              <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
                <h2 className="font-semibold">Needs attention</h2>
                <p className="text-xs muted">Down, degraded or high-risk APIs first</p>
              </header>
              {attention.length === 0 ? (
                <p className="p-4 text-sm muted">Everything looks healthy right now. 👍</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="tbl">
                    <thead><tr><th>API</th><th>Status</th><th>Risk</th><th>Avg (1h)</th></tr></thead>
                    <tbody>
                      {attention.map((r) => (
                        <tr key={r.id}>
                          <td><Link to={`/apis/${r.id}`} className="text-brand-indigo hover:underline">{r.name}</Link></td>
                          <td><span className={`pill ${STATUS[r.status].pill}`}>{STATUS[r.status].label}</span></td>
                          <td>
                            {r.risk?.ready
                              ? <span className={`pill ${RISK_PILL[r.risk.risk_level]}`}>{r.risk.risk_level} ({r.risk.risk_score})</span>
                              : <span className="pill pill-paused">Learning</span>}
                          </td>
                          <td className="mono">{ms(r.metrics?.['1h']?.avg_ms)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>

            <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
              <header className="flex items-center justify-between p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
                <h2 className="font-semibold">Recent incidents</h2>
                <Link to="/incidents" className="text-xs text-brand-indigo hover:underline">View all</Link>
              </header>
              {incidents.length === 0 ? (
                <p className="p-4 text-sm muted">No incidents. All good.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="tbl">
                    <thead><tr><th>API</th><th>What happened</th><th>Status</th><th>Started</th></tr></thead>
                    <tbody>
                      {incidents.slice(0, 5).map((i) => (
                        <tr key={i.id}>
                          <td><Link to={`/apis/${i.api_id}`} className="text-brand-indigo hover:underline">{i.api_name}</Link></td>
                          <td className="text-xs">{i.reason}</td>
                          <td><span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span></td>
                          <td className="text-xs muted whitespace-nowrap">{timeAgo(i.started_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          </section>
        </>
      )}
    </>
  )
}
