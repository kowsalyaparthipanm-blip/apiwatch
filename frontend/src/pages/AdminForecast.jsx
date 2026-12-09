import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAdminForecast } from '../lib/api'

const TREND = {
  degrading: { label: 'Degrading', pill: 'pill-err' },
  stable: { label: 'Stable', pill: 'pill-ok' },
  improving: { label: 'Improving', pill: 'pill-info' },
}
const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }

const fmtBytes = (b) => {
  if (b == null) return '-'
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

function Metric({ label, value, note, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function AdminForecast() {
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      getAdminForecast().then((x) => alive && (setD(x), setError(null))).catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const ready = (d?.apis || []).filter((a) => a.ready).sort((a, b) => b.downtime_risk - a.downtime_risk)
  const learning = (d?.apis || []).filter((a) => !a.ready)
  const degrading = ready.filter((a) => a.trend === 'degrading').length
  const highRisk = ready.filter((a) => a.risk_level === 'high').length
  const avgFail = ready.length
    ? (ready.reduce((s, a) => s + a.predicted_fail_percent, 0) / ready.length).toFixed(1)
    : null

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Forecast</h1>
        <p className="text-[13px] muted">
          Next-hour prediction for every active API, using a linear trend over the last 6 hours of checks.
        </p>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {!d && !error && <p className="muted">Loading forecast...</p>}

      {d && (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
            <Metric label="APIs degrading" value={degrading} accent="pink"
              color={degrading ? 'var(--err-fg)' : undefined} note={`of ${ready.length} with a forecast`} />
            <Metric label="High downtime risk" value={highRisk} accent="indigo"
              color={highRisk ? 'var(--err-fg)' : undefined} note="Risk score 60 or more" />
            <Metric label="Avg predicted failure" value={avgFail != null ? `${avgFail}%` : null} accent="amber"
              note="Across forecasted APIs" />
            <Metric label="Still learning" value={learning.length} accent="teal"
              note="Need about 2 hours of data" />
          </section>

          <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
            <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
              <h2 className="font-semibold">Predicted risk by API</h2>
              <p className="text-xs muted">Sorted by downtime risk. Click an API for its full forecast chart.</p>
            </header>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>API</th><th>Owner</th><th>Trend (1h)</th><th>Latency now → +1h</th><th>Predicted failure</th><th>Downtime risk</th></tr>
                </thead>
                <tbody>
                  {ready.map((a) => (
                    <tr key={a.api_id}>
                      <td>
                        <Link to={`/apis/${a.api_id}#insights`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                      </td>
                      <td className="text-xs muted">{a.owner ?? '-'}</td>
                      <td>
                        <span className={`pill ${TREND[a.trend].pill}`}>
                          {TREND[a.trend].label} ({a.change_percent > 0 ? '+' : ''}{a.change_percent}%)
                        </span>
                      </td>
                      <td className="mono text-xs">
                        {a.current_ms != null ? `${Math.round(a.current_ms)}ms` : '-'} → {a.predicted_ms != null ? `${Math.round(a.predicted_ms)}ms` : '-'}
                      </td>
                      <td className="mono text-xs">{a.predicted_fail_percent}%</td>
                      <td><span className={`pill ${RISK_PILL[a.risk_level]}`}>{a.risk_level} ({a.downtime_risk})</span></td>
                    </tr>
                  ))}
                  {learning.map((a) => (
                    <tr key={a.api_id}>
                      <td>
                        <Link to={`/apis/${a.api_id}#insights`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                      </td>
                      <td className="text-xs muted">{a.owner ?? '-'}</td>
                      <td colSpan={4}>
                        <span className="pill pill-paused">Learning ({a.buckets ?? 0} / {a.needed ?? 12} buckets)</span>
                      </td>
                    </tr>
                  ))}
                  {d.apis.length === 0 && (
                    <tr><td colSpan={6} className="text-sm muted">No active APIs.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>

          <article className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
            <header>
              <h2 className="font-semibold">Storage projection (30 days)</h2>
              <p className="text-xs muted">Based on the current average number of checks per day.</p>
            </header>
            <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div><dt className="text-xs muted">Checks per day</dt><dd className="mono text-lg font-semibold">{d.capacity.checks_per_day.toLocaleString()}</dd></div>
              <div><dt className="text-xs muted">Stored checks now</dt><dd className="mono text-lg font-semibold">{d.capacity.total_checks.toLocaleString()}</dd></div>
              <div><dt className="text-xs muted">Rows in 30 days</dt><dd className="mono text-lg font-semibold">{d.capacity.projected_rows_30d.toLocaleString()}</dd></div>
              <div><dt className="text-xs muted">Database size in 30 days</dt><dd className="mono text-lg font-semibold">{fmtBytes(d.capacity.projected_size_30d_bytes)}</dd></div>
            </dl>
          </article>
        </>
      )}
    </>
  )
}
