import { useEffect, useState } from 'react'
import { getAnomalies } from '../lib/api'

const LEVEL = {
  low: 'bg-green-100 text-green-700',
  medium: 'bg-yellow-100 text-yellow-700',
  high: 'bg-red-100 text-red-700',
}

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
    <div className="bg-white rounded-xl shadow p-4 mb-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold">Risk &amp; anomaly detection</h2>
        <div className="flex gap-2">
          {RANGES.map((r) => (
            <button
              key={r.label}
              onClick={() => setHours(r.hours)}
              className={`px-3 py-1 rounded text-sm ${
                hours === r.hours ? 'bg-blue-600 text-white' : 'bg-gray-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {d && !d.ready && (
        <p className="text-sm text-gray-500">
          Learning normal behaviour... {d.checks} / {d.needed} checks collected.
        </p>
      )}

      {d?.ready && (
        <>
          <div className="flex flex-wrap items-center gap-4 mb-4">
            <span className={`px-3 py-1 rounded-full text-sm font-medium ${LEVEL[d.risk_level]}`}>
              {d.risk_level.toUpperCase()} risk
            </span>
            <span className="text-2xl font-bold">{d.risk_score}<span className="text-sm text-gray-500"> / 100</span></span>
            <div className="text-sm text-gray-600">
              {d.reasons.map((r) => <p key={r}>• {r}</p>)}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4 text-sm">
            <div><p className="text-xs text-gray-500">Normal (median)</p><p className="font-semibold">{d.baseline_ms != null ? `${Math.round(d.baseline_ms)} ms` : '-'}</p></div>
            <div><p className="text-xs text-gray-500">Recent (median)</p><p className="font-semibold">{d.recent_ms != null ? `${Math.round(d.recent_ms)} ms` : '-'}</p></div>
            <div><p className="text-xs text-gray-500">Recent failures</p><p className="font-semibold">{d.recent_fail_percent}%</p></div>
            <div><p className="text-xs text-gray-500">Spikes found</p><p className="font-semibold">{d.anomaly_count}</p></div>
          </div>

          <h3 className="text-sm text-gray-500 mb-2">Latest latency spikes</h3>
          {d.anomalies.length === 0 ? (
            <p className="text-sm text-gray-500">No spikes detected. 👍</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500">
                  <th className="py-1">Time</th><th>Response</th><th>Severity (z)</th>
                </tr>
              </thead>
              <tbody>
                {d.anomalies.slice(0, 8).map((a) => (
                  <tr key={a.time} className="border-t">
                    <td className="py-1">{new Date(a.time).toLocaleString()}</td>
                    <td>{Math.round(a.response_time_ms)} ms</td>
                    <td>{a.z_score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  )
}