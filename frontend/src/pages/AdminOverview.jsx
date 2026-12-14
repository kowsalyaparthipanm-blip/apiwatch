import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts'
import { getAdminStats, getAdminReport, getAdminRisk, getInsights } from '../lib/api'

const RANGES = [
  { label: '1h', hours: 1 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
]

const RISK_COLOR = { low: '#16a34a', medium: '#d97706', high: '#dc2626' }
const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }

function StatCard({ label, value, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col justify-between gap-2`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
    </article>
  )
}

const uptimeColor = (u) =>
  u == null ? undefined : u < 90 ? 'var(--err-fg)' : u < 99 ? 'var(--warn-fg)' : 'var(--ok-fg)'

export default function AdminOverview() {
  const [stats, setStats] = useState(null)
  const [report, setReport] = useState([])
  const [risk, setRisk] = useState([])
  const [insights, setInsights] = useState(null)
  const [hours, setHours] = useState(24)
  const [error, setError] = useState('')

  useEffect(() => {
    const load = () => getAdminStats().then(setStats).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const load = () => getAdminReport(hours).then((d) => setReport(d.apis)).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [hours])

  useEffect(() => {
    const load = () => getAdminRisk().then(setRisk).catch(() => {})
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const load = () => getInsights().then(setInsights).catch(() => {})
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [])

  const chartData = report.filter((r) => r.avg_ms != null).map((r) => ({ name: r.name, avg_ms: Math.round(r.avg_ms) }))
  const board = risk.filter((r) => r.ready).sort((a, b) => b.risk_score - a.risk_score).slice(0, 6)
  const learning = risk.filter((r) => !r.ready).length

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin Overview</h1>
          <p className="text-[13px] muted">Platform-wide uptime, system report metrics, and global AI risk board.</p>
        </div>
        {stats && (
          <span className={`pill ${stats.open_incidents > 0 ? 'pill-err' : 'pill-ok'}`} style={{ padding: '4px 12px' }}>
            {stats.open_incidents > 0 ? `${stats.open_incidents} open incident${stats.open_incidents > 1 ? 's' : ''}` : 'All systems operational'}
          </span>
        )}
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      {stats?.maintenance && (
        <p className="banner banner-warn">
          Maintenance mode is ON. Checks and alert emails are paused.{' '}
          <Link to="/admin/settings" className="underline font-semibold">Turn it off in Settings</Link>
        </p>
      )}

      <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 items-stretch">
        <StatCard label="Total users" value={stats?.total_users} accent="indigo" />
        <StatCard label="All APIs" value={stats ? `${stats.active_apis} / ${stats.total_apis}` : null} accent="pink" />
        <StatCard label="Up (healthy)" value={stats?.up} accent="teal" color="var(--ok-fg)" />
        <StatCard label="Degraded" value={stats?.degraded} accent="amber" color="var(--warn-fg)" />
        <StatCard label="Down" value={stats?.down} accent="indigo" color="var(--err-fg)" />
        <StatCard label="Platform uptime" value={stats?.uptime_24h != null ? `${stats.uptime_24h}%` : null}
          accent="teal" color={uptimeColor(stats?.uptime_24h)} />
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <article className="lg:col-span-7 card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">System report</h2>
            <div className="flex items-center gap-3">
              {stats && <span className="mono text-xs text-brand-indigo">{stats.checks_24h?.toLocaleString()} checks / 24h</span>}
              <div className="inline-flex gap-1">
                {RANGES.map((r) => (
                  <button key={r.label} onClick={() => setHours(r.hours)}
                    className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
                ))}
              </div>
            </div>
          </header>

          {chartData.length > 0 && (
            <div className="inset" style={{ height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="avg_ms" name="Avg ms" fill="#db2777" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="overflow-x-auto">
            {report.length === 0 ? (
              <p className="text-sm muted">No data yet.</p>
            ) : (
              <table className="tbl">
                <thead>
                  <tr><th>API</th><th>Owner</th><th>Checks</th><th>Uptime</th><th>Avg</th><th>P95</th><th>Incidents</th></tr>
                </thead>
                <tbody>
                  {report.map((r) => (
                    <tr key={r.api_id}>
                      <td>
                        <Link to={`/apis/${r.api_id}`} className="font-medium text-brand-indigo hover:underline">{r.name}</Link>
                        {!r.is_active && <span className="ml-2 text-xs muted">(paused)</span>}
                      </td>
                      <td className="text-xs muted">{r.owner ?? '-'}</td>
                      <td className="mono text-xs">{r.total_checks.toLocaleString()}</td>
                      <td className="mono text-xs" style={{ color: uptimeColor(r.uptime_percent) }}>
                        {r.uptime_percent != null ? `${r.uptime_percent}%` : '-'}
                      </td>
                      <td className="mono text-xs">{r.avg_ms != null ? `${Math.round(r.avg_ms)}ms` : '-'}</td>
                      <td className="mono text-xs">{r.p95_ms != null ? `${Math.round(r.p95_ms)}ms` : '-'}</td>
                      <td className="mono text-xs" style={r.incidents > 0 ? { color: 'var(--err-fg)' } : undefined}>{r.incidents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </article>

        <article className="lg:col-span-5 card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
          <header className="flex items-center justify-between">
            <h2 className="font-semibold">Global risk board</h2>
            <Link to="/admin/apis" className="text-xs font-medium text-brand-indigo hover:underline">View all APIs</Link>
          </header>
          {board.length === 0 ? (
            <p className="text-sm muted">
              {learning > 0 ? `${learning} API(s) still learning normal behaviour.` : 'No risk data yet.'}
            </p>
          ) : (
            <ul className="flex flex-col gap-4">
              {board.map((r) => (
                <li key={r.api_id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Link to={`/apis/${r.api_id}`} className="text-sm font-medium hover:underline">{r.name}</Link>
                    <span className={`pill ${RISK_PILL[r.risk_level]}`}>{r.risk_level} ({r.risk_score})</span>
                  </div>
                  <div className="h-1.5 rounded-full" style={{ background: 'var(--surface-elevated)' }}>
                    <div className="h-1.5 rounded-full" style={{ width: `${r.risk_score}%`, background: RISK_COLOR[r.risk_level] }} />
                  </div>
                  <span className="text-xs muted">{r.owner}</span>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>

      {insights && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <article className="card card-amber flex flex-col gap-4" style={{ padding: 24 }}>
            <h2 className="font-semibold">Slowest APIs (24h)</h2>
            {insights.slowest.length === 0 ? (
              <p className="text-sm muted">Not enough check data yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {insights.slowest.map((a) => (
                  <li key={a.api_id} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <Link to={`/apis/${a.api_id}`} className="text-sm font-medium hover:underline truncate">{a.name}</Link>
                      <span className="mono text-xs">{Math.round(a.avg_ms)}ms avg</span>
                    </div>
                    <div className="h-1.5 rounded-full" style={{ background: 'var(--surface-elevated)' }}>
                      <div className="h-1.5 rounded-full"
                        style={{ width: `${Math.max(4, (a.avg_ms / insights.slowest[0].avg_ms) * 100)}%`, background: '#d97706' }} />
                    </div>
                    <span className="text-xs muted">
                      {a.owner ?? 'unknown'}{a.p95_ms != null ? ` - p95 ${Math.round(a.p95_ms)}ms` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
            <h2 className="font-semibold">Most incidents (30 days)</h2>
            {insights.incident_users.length === 0 ? (
              <p className="text-sm muted">No incidents in the last 30 days.</p>
            ) : (
              <ul className="flex flex-col">
                {insights.incident_users.map((u) => (
                  <li key={u.user_id} className="flex items-center justify-between gap-2 py-2"
                    style={{ borderTop: '1px solid var(--outline-variant)' }}>
                    <Link to={`/admin/users/${u.user_id}`} className="text-sm hover:underline truncate">{u.email}</Link>
                    <span className="pill pill-err">{u.incidents}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="card card-teal flex flex-col gap-4" style={{ padding: 24 }}>
            <h2 className="font-semibold">New signups (14 days)</h2>
            <div className="inset" style={{ height: 180 }}>
              <ResponsiveContainer>
                <BarChart data={insights.signups.map((d) => ({ ...d, label: d.day.slice(5) }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={2} />
                  <YAxis allowDecimals={false} width={28} />
                  <Tooltip />
                  <Bar dataKey="signups" name="Signups" fill="#0d9488" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <span className="text-xs muted">
              {insights.signups.reduce((n, d) => n + d.signups, 0)} new users in 14 days
            </span>
          </article>
        </section>
      )}
    </>
  )
}
