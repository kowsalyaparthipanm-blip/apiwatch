import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, Legend } from 'recharts'
import { getAdminAnalytics } from '../lib/api'
import { downloadCsv, fmtDuration } from '../lib/csv'

const RANGES = [
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
  { label: '30d', hours: 720 },
]

const uptimeColor = (u) =>
  u == null ? undefined : u < 90 ? 'var(--err-fg)' : u < 99 ? 'var(--warn-fg)' : 'var(--ok-fg)'

function Metric({ label, value, note, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function AdminReports() {
  const [hours, setHours] = useState(168)
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    setD(null)
    getAdminAnalytics(hours)
      .then((x) => alive && (setD(x), setError(null)))
      .catch((e) => alive && setError(e.message))
    return () => { alive = false }
  }, [hours])

  const label = RANGES.find((r) => r.hours === hours)?.label

  const failing = (d?.per_api || []).filter((a) => a.failures > 0).sort((a, b) => b.failures - a.failures).slice(0, 5)
  const slowest = (d?.per_api || []).filter((a) => a.p95_ms != null).sort((a, b) => b.p95_ms - a.p95_ms).slice(0, 5)
  const users = [...(d?.per_user || [])].sort((a, b) => b.checks - a.checks)

  const exportApis = () =>
    downloadCsv(`apiwatch-apis-${label}.csv`, [
      { key: 'name', label: 'API' }, { key: 'owner', label: 'Owner' }, { key: 'checks', label: 'Checks' },
      { key: 'failures', label: 'Failures' }, { key: 'uptime_percent', label: 'Uptime %' },
      { key: 'avg_ms', label: 'Avg ms' }, { key: 'p95_ms', label: 'P95 ms' }, { key: 'incidents', label: 'Incidents' },
    ], d.per_api)

  const exportUsers = () =>
    downloadCsv(`apiwatch-users-${label}.csv`, [
      { key: 'email', label: 'User' }, { key: 'role', label: 'Role' }, { key: 'apis', label: 'APIs' },
      { key: 'quota', label: 'Quota' }, { key: 'checks', label: 'Checks' },
      { key: 'uptime_percent', label: 'Uptime %' }, { key: 'incidents', label: 'Incidents' },
    ], d.per_user)

  const chart = (d?.incidents_per_day || []).map((r) => ({
    day: new Date(r.day).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    opened: r.opened,
    resolved: r.resolved,
  }))

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
          <p className="text-[13px] muted">Platform usage, reliability, and incident response over a chosen period.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex gap-1">
            {RANGES.map((r) => (
              <button key={r.label} onClick={() => setHours(r.hours)}
                className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
            ))}
          </div>
          <button className="btn-ghost" onClick={exportApis} disabled={!d}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>download</span>APIs CSV
          </button>
          <button className="btn-ghost" onClick={exportUsers} disabled={!d}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>download</span>Users CSV
          </button>
        </div>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {!d && !error && <p className="muted">Loading report...</p>}

      {d && (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-5 gap-4 items-stretch">
            <Metric label="Total checks" value={d.totals.checks.toLocaleString()} accent="indigo" note={`Last ${label}`} />
            <Metric label="Platform uptime" value={d.totals.uptime_percent != null ? `${d.totals.uptime_percent}%` : null}
              accent="teal" color={uptimeColor(d.totals.uptime_percent)} note="All APIs combined" />
            <Metric label="Avg response" value={d.totals.avg_ms != null ? `${Math.round(d.totals.avg_ms)}ms` : null}
              accent="pink" note="Weighted by checks" />
            <Metric label="Incidents" value={d.totals.incidents} accent="amber"
              color={d.totals.open_incidents ? 'var(--err-fg)' : undefined}
              note={`${d.totals.open_incidents} still open`} />
            <Metric label="MTTR" value={fmtDuration(d.totals.mttr_seconds)} accent="indigo"
              note="Mean time to resolve" />
          </section>

          <article className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
            <h2 className="font-semibold">Incidents per day</h2>
            {chart.length === 0 ? (
              <p className="text-sm muted">No incidents in this period. 👍</p>
            ) : (
              <div className="inset" style={{ height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={chart}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="day" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="opened" name="Opened" fill="#dc2626" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="resolved" name="Resolved" fill="#16a34a" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </article>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <article className="card card-amber overflow-hidden" style={{ padding: 0 }}>
              <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
                <h2 className="font-semibold">Top failing APIs</h2>
              </header>
              {failing.length === 0 ? (
                <p className="p-4 text-sm muted">No failed checks in this period. 👍</p>
              ) : (
                <table className="tbl">
                  <thead><tr><th>API</th><th>Failures</th><th>Uptime</th><th>Incidents</th></tr></thead>
                  <tbody>
                    {failing.map((a) => (
                      <tr key={a.api_id}>
                        <td>
                          <Link to={`/apis/${a.api_id}`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                          <p className="text-xs muted">{a.owner}</p>
                        </td>
                        <td className="mono text-xs" style={{ color: 'var(--err-fg)' }}>{a.failures.toLocaleString()}</td>
                        <td className="mono text-xs" style={{ color: uptimeColor(a.uptime_percent) }}>{a.uptime_percent}%</td>
                        <td className="mono text-xs">{a.incidents}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>

            <article className="card card-teal overflow-hidden" style={{ padding: 0 }}>
              <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
                <h2 className="font-semibold">Slowest APIs (P95)</h2>
              </header>
              {slowest.length === 0 ? (
                <p className="p-4 text-sm muted">No latency data yet.</p>
              ) : (
                <table className="tbl">
                  <thead><tr><th>API</th><th>P95</th><th>Avg</th><th>Checks</th></tr></thead>
                  <tbody>
                    {slowest.map((a) => (
                      <tr key={a.api_id}>
                        <td>
                          <Link to={`/apis/${a.api_id}`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                          <p className="text-xs muted">{a.owner}</p>
                        </td>
                        <td className="mono text-xs">{Math.round(a.p95_ms)}ms</td>
                        <td className="mono text-xs">{a.avg_ms != null ? `${Math.round(a.avg_ms)}ms` : '-'}</td>
                        <td className="mono text-xs">{a.checks.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          </section>

          <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
            <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
              <h2 className="font-semibold">Usage by user</h2>
              <p className="text-xs muted">Click a user for their APIs, incidents, and recent activity.</p>
            </header>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>User</th><th>Role</th><th>APIs / quota</th><th>Checks</th><th>Uptime</th><th>Incidents</th></tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.user_id}>
                      <td>
                        <Link to={`/admin/users/${u.user_id}`} className="font-medium text-brand-indigo hover:underline">{u.email}</Link>
                        {!u.is_active && <span className="ml-2 pill pill-paused">Suspended</span>}
                      </td>
                      <td><span className={`pill ${u.role === 'admin' ? 'pill-info' : 'pill-paused'} capitalize`}>{u.role}</span></td>
                      <td className="mono text-xs">{u.apis} / {u.role === 'admin' ? '∞' : u.quota}</td>
                      <td className="mono text-xs">{u.checks.toLocaleString()}</td>
                      <td className="mono text-xs" style={{ color: uptimeColor(u.uptime_percent) }}>
                        {u.uptime_percent != null ? `${u.uptime_percent}%` : '-'}
                      </td>
                      <td className="mono text-xs">{u.incidents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}
    </>
  )
}
