import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch, getRiskSummary, getForecast } from '../lib/api'

const TREND = {
  degrading: { label: 'Degrading', pill: 'pill-err' },
  stable: { label: 'Stable', pill: 'pill-ok' },
  improving: { label: 'Improving', pill: 'pill-info' },
}
const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }

function Metric({ label, value, note, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function UserRisk() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const apis = await apiFetch('/apis').then((r) => r.json())
        if (!Array.isArray(apis)) return
        const risk = await getRiskSummary().catch(() => ({}))
        const items = await Promise.all(
          apis.filter((a) => a.is_active).map(async (a) => {
            const f = await getForecast(a.id).catch(() => null)
            return { api: a, risk: risk[a.id], f }
          })
        )
        if (alive) { setRows(items); setError(null) }
      } catch (e) { if (alive) setError(e.message) }
    }
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const score = (r) => (r.risk?.ready ? r.risk.risk_score : -1)
  const sorted = [...(rows || [])].sort((a, b) => score(b) - score(a))
  const high = sorted.filter((r) => r.risk?.ready && r.risk.risk_level === 'high').length
  const degrading = sorted.filter((r) => r.f?.ready && r.f.trend === 'degrading').length
  const forecasted = sorted.filter((r) => r.f?.ready)
  const avgFail = forecasted.length
    ? (forecasted.reduce((s, r) => s + r.f.predicted_fail_percent, 0) / forecasted.length).toFixed(1) : null
  const learning = sorted.filter((r) => !r.risk?.ready && !r.f?.ready).length

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Risk &amp; Forecasting</h1>
        <p className="text-[13px] muted">
          Current risk (anomaly detection over 24h) and a next-hour trend forecast for each of your active APIs.
        </p>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {!rows && !error && <p className="muted">Analysing your APIs...</p>}

      {rows && (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
            <Metric label="High risk now" value={high} accent="pink" color={high ? 'var(--err-fg)' : undefined} note="Risk score 60 or more" />
            <Metric label="Degrading trend" value={degrading} accent="indigo" color={degrading ? 'var(--err-fg)' : undefined} note="Next-hour forecast" />
            <Metric label="Avg predicted failure" value={avgFail != null ? `${avgFail}%` : null} accent="amber" note="Across forecasted APIs" />
            <Metric label="Still learning" value={learning} accent="teal" note="Need more check history" />
          </section>

          <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
            <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
              <h2 className="font-semibold">Your APIs by risk</h2>
              <p className="text-xs muted">Click an API for its full charts and spike history.</p>
            </header>
            {sorted.length === 0 ? (
              <p className="p-4 text-sm muted">No active APIs to analyse.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr><th>API</th><th>Risk now</th><th>Trend (1h)</th><th>Latency now → +1h</th><th>Predicted failure</th><th>Downtime risk</th></tr>
                  </thead>
                  <tbody>
                    {sorted.map(({ api, risk, f }) => (
                      <tr key={api.id}>
                        <td>
                          <Link to={`/apis/${api.id}#insights`} className="font-medium text-brand-indigo hover:underline">{api.name}</Link>
                        </td>
                        <td>
                          {risk?.ready
                            ? <span className={`pill ${RISK_PILL[risk.risk_level]}`}>{risk.risk_level} ({risk.risk_score})</span>
                            : <span className="pill pill-paused">Learning</span>}
                        </td>
                        {f?.ready ? (
                          <>
                            <td>
                              <span className={`pill ${TREND[f.trend].pill}`}>
                                {TREND[f.trend].label} ({f.change_percent > 0 ? '+' : ''}{f.change_percent}%)
                              </span>
                            </td>
                            <td className="mono text-xs">
                              {f.history.length ? `${Math.round(f.history[f.history.length - 1].avg_ms)}ms` : '-'} → {f.forecast.length ? `${Math.round(f.forecast[f.forecast.length - 1].predicted_ms)}ms` : '-'}
                            </td>
                            <td className="mono text-xs">{f.predicted_fail_percent}%</td>
                            <td><span className={`pill ${RISK_PILL[f.risk_level]}`}>{f.risk_level} ({f.downtime_risk})</span></td>
                          </>
                        ) : (
                          <td colSpan={4}>
                            <span className="pill pill-paused">Forecast learning ({f?.buckets ?? 0} / {f?.needed ?? 12} buckets)</span>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </>
      )}
    </div>
  )
}
