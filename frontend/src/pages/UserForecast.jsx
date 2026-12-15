import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts'
import { apiFetch, getForecast } from '../lib/api'
import { RISK_PILL } from '../lib/apiStatus'

const TREND = {
  degrading: { label: 'Degrading', pill: 'pill-err' },
  stable: { label: 'Stable', pill: 'pill-ok' },
  improving: { label: 'Improving', pill: 'pill-info' },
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

const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

// history (solid line) followed by the prediction (dashed line)
function chartData(f) {
  const hist = (f.history || []).map((h) => ({ t: hhmm(h.time), actual: h.avg_ms }))
  const lastActual = hist.length ? hist[hist.length - 1].actual : null
  const pred = (f.forecast || []).map((p, i) => ({
    t: hhmm(p.time), predicted: p.predicted_ms,
    // start the dashed line at the last real point so the two lines join up
    ...(i === 0 && lastActual != null ? {} : {}),
  }))
  if (hist.length && pred.length) hist[hist.length - 1].predicted = lastActual
  return [...hist, ...pred]
}

export default function UserForecast() {
  const [items, setItems] = useState(null)      // [{ api, f }]
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        const list = await apiFetch('/apis').then((r) => r.json())
        if (!alive || !Array.isArray(list)) return
        const active = list.filter((a) => a.is_active)
        const out = await Promise.all(active.map(async (a) => {
          const f = await getForecast(a.id).catch(() => ({ ready: false, buckets: 0, needed: 12 }))
          return { api: a, f }
        }))
        if (!alive) return
        setItems(out)
        setError(null)
      } catch (e) { if (alive) setError(e.message) }
    }
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const ready = (items || []).filter((x) => x.f.ready).sort((a, b) => b.f.downtime_risk - a.f.downtime_risk)
  const learning = (items || []).filter((x) => !x.f.ready)
  const degrading = ready.filter((x) => x.f.trend === 'degrading').length
  const highRisk = ready.filter((x) => x.f.risk_level === 'high').length
  const avgFail = ready.length
    ? (ready.reduce((s, x) => s + x.f.predicted_fail_percent, 0) / ready.length).toFixed(1)
    : null

  const current = ready.find((x) => x.api.id === selected) || ready[0] || null

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">AI Risk &amp; Forecasting</h1>
        <p className="text-[13px] muted">
          Next-hour prediction for each of your APIs, using the trend of the last 6 hours of checks.
        </p>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {!items && !error && <p className="muted">Loading forecast...</p>}

      {items && (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
            <Metric label="APIs degrading" value={degrading} accent="pink"
              color={degrading ? 'var(--err-fg)' : undefined} note={`of ${ready.length} with a forecast`} />
            <Metric label="High downtime risk" value={highRisk} accent="indigo"
              color={highRisk ? 'var(--err-fg)' : undefined} note="Risk score 60 or more" />
            <Metric label="Avg predicted failure" value={avgFail != null ? `${avgFail}%` : null} accent="amber"
              note="Across forecasted APIs" />
            <Metric label="Still learning" value={learning.length} accent="teal" note="Need about 2 hours of data" />
          </section>

          {current && (
            <article className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
              <header className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{current.api.name}: response time forecast</h2>
                  <p className="text-xs muted">
                    Solid line = measured average. Dashed line = predicted for the next hour. Pick another API in the table below.
                  </p>
                </div>
                <Link to={`/apis/${current.api.id}#insights`} className="text-xs font-medium text-brand-indigo hover:underline">
                  Open full details
                </Link>
              </header>
              <div className="inset" style={{ height: 260 }}>
                <ResponsiveContainer>
                  <LineChart data={chartData(current.f)}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="t" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                    <YAxis unit="ms" width={56} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="actual" name="Measured" stroke="#4f46e5" strokeWidth={2} dot={false} connectNulls />
                    <Line type="monotone" dataKey="predicted" name="Predicted" stroke="#d97706" strokeWidth={2}
                      strokeDasharray="6 4" dot={false} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>
          )}

          <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
            <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
              <h2 className="font-semibold">Predicted risk by API</h2>
              <p className="text-xs muted">Sorted by downtime risk. Click a row to show its chart above.</p>
            </header>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>API</th><th>Trend (1h)</th><th>Latency now → +1h</th><th>Predicted failure</th><th>Downtime risk</th></tr>
                </thead>
                <tbody>
                  {ready.map(({ api, f }) => {
                    const now = f.history?.length ? f.history[f.history.length - 1].avg_ms : null
                    const next = f.forecast?.length ? f.forecast[f.forecast.length - 1].predicted_ms : null
                    return (
                      <tr key={api.id} onClick={() => setSelected(api.id)} style={{ cursor: 'pointer' }}
                        className={current?.api.id === api.id ? 'font-medium' : ''}>
                        <td>
                          <Link to={`/apis/${api.id}#insights`} onClick={(e) => e.stopPropagation()}
                            className="font-medium text-brand-indigo hover:underline">{api.name}</Link>
                        </td>
                        <td>
                          <span className={`pill ${TREND[f.trend].pill}`}>
                            {TREND[f.trend].label} ({f.change_percent > 0 ? '+' : ''}{f.change_percent}%)
                          </span>
                        </td>
                        <td className="mono text-xs">
                          {now != null ? `${Math.round(now)}ms` : '-'} → {next != null ? `${Math.round(next)}ms` : '-'}
                        </td>
                        <td className="mono text-xs">{f.predicted_fail_percent}%</td>
                        <td><span className={`pill ${RISK_PILL[f.risk_level]}`}>{f.risk_level} ({f.downtime_risk})</span></td>
                      </tr>
                    )
                  })}
                  {learning.map(({ api, f }) => (
                    <tr key={api.id}>
                      <td>
                        <Link to={`/apis/${api.id}#insights`} className="font-medium text-brand-indigo hover:underline">{api.name}</Link>
                      </td>
                      <td colSpan={4}>
                        <span className="pill pill-paused">Learning ({f.buckets ?? 0} / {f.needed ?? 12} buckets)</span>
                      </td>
                    </tr>
                  ))}
                  {items.length === 0 && (
                    <tr><td colSpan={5} className="text-sm muted">
                      No active APIs. <Link to="/apis" className="underline">Add one in API Management</Link>.
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}
    </div>
  )
}
