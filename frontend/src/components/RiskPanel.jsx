import { useEffect, useState } from 'react'
import { getAnomalies } from '../lib/api'

const LEVEL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }
const RANGES = [
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
]

export default function RiskPanel({ apiId }) {
  const [hours, setHours] = useState(24)
  const [d, setD] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    const load = () =>
      getAnomalies(apiId, hours)
        .then((x) => alive && setD(x))
        .catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [apiId, hours])

  return (
    <article className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Risk &amp; anomaly detection</h2>
        <div className="inline-flex gap-1">
          {RANGES.map((r) => (
            <button key={r.label} onClick={() => setHours(r.hours)}
              className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
          ))}
        </div>
      </header>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}

      {d && !d.ready && (
        <p className="text-sm muted">
          Learning normal behaviour... {d.checks} / {d.needed} checks collected.
        </p>
      )}

      {d?.ready && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className={`pill ${LEVEL[d.risk_level]}`}>{d.risk_level.toUpperCase()} risk</span>
            <span className="mono text-2xl font-bold">
              {d.risk_score}<span className="text-sm muted"> / 100</span>
            </span>
          </div>
          <ul className="list-disc pl-5 text-[13px] muted flex flex-col gap-1">
            {d.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>

          <div className="grid grid-cols-2 gap-4">
            <div><p className="text-xs muted">Normal (median)</p>
              <p className="mono font-medium">{d.baseline_ms != null ? `${Math.round(d.baseline_ms)}ms` : '-'}</p></div>
            <div><p className="text-xs muted">Recent (median)</p>
              <p className="mono font-medium">{d.recent_ms != null ? `${Math.round(d.recent_ms)}ms` : '-'}</p></div>
            <div><p className="text-xs muted">Recent failures</p>
              <p className="mono font-medium">{d.recent_fail_percent}%</p></div>
            <div><p className="text-xs muted">Spikes found</p>
              <p className="mono font-medium">{d.anomaly_count}</p></div>
          </div>

          <div>
            <h3 className="text-sm font-semibold mb-2">Latest latency spikes</h3>
            {d.anomalies.length === 0 ? (
              <p className="text-sm muted">No spikes detected. 👍</p>
            ) : (
              <table className="tbl">
                <thead><tr><th>Time</th><th>Latency</th><th>Z-score</th></tr></thead>
                <tbody>
                  {d.anomalies.slice(0, 6).map((a) => (
                    <tr key={a.time}>
                      <td className="mono text-xs">{new Date(a.time).toLocaleString()}</td>
                      <td className="mono text-xs" style={{ color: 'var(--err-fg)' }}>{Math.round(a.response_time_ms)}ms</td>
                      <td className="mono text-xs">{a.z_score}σ</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </article>
  )
}
