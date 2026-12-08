import { useEffect, useState } from 'react'
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from 'recharts'
import { getAnalysis } from '../lib/api'

const RANGES = [
  { label: '6h', hours: 6 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
]

const ms = (v) => (v != null ? `${Math.round(v)}ms` : null)

function Tile({ label, value }) {
  return (
    <div className="inset" style={{ padding: 12 }}>
      <p className="text-xs muted">{label}</p>
      <p className="mono text-lg font-semibold">{value ?? '-'}</p>
    </div>
  )
}

export default function PerformanceAnalysis({ apiId }) {
  const [hours, setHours] = useState(24)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    const load = () =>
      getAnalysis(apiId, hours)
        .then((d) => alive && setData(d))
        .catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [apiId, hours])

  const s = data?.summary
  const hourly = (data?.hourly || []).map((h) => ({
    ...h,
    label: new Date(h.time).toLocaleString([], {
      hour: '2-digit', minute: '2-digit', ...(hours > 24 ? { day: 'numeric', month: 'short' } : {}),
    }),
  }))

  return (
    <article className="card card-teal flex flex-col gap-6" style={{ padding: 24 }}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Performance analysis</h2>
        <div className="inline-flex gap-1">
          {RANGES.map((r) => (
            <button key={r.label} onClick={() => setHours(r.hours)}
              className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
          ))}
        </div>
      </header>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}

      {s && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Tile label="Uptime" value={s.uptime_percent != null ? `${s.uptime_percent}%` : null} />
          <Tile label="Error rate" value={s.error_rate_percent != null ? `${s.error_rate_percent}%` : null} />
          <Tile label="Total checks" value={s.total_checks?.toLocaleString()} />
          <Tile label="Avg" value={ms(s.avg_ms)} />
          <Tile label="Min" value={ms(s.min_ms)} />
          <Tile label="Median (P50)" value={ms(s.p50_ms)} />
          <Tile label="P95" value={ms(s.p95_ms)} />
          <Tile label="P99 / Max" value={s.p99_ms != null ? `${ms(s.p99_ms)} / ${ms(s.max_ms)}` : null} />
        </div>
      )}

      {hourly.length > 0 && (
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <h3 className="text-sm muted mb-2">Uptime % per hour</h3>
            <div className="inset" style={{ height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={hourly}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" minTickGap={30} />
                  <YAxis domain={[0, 100]} />
                  <Tooltip />
                  <Bar dataKey="uptime_percent" name="Uptime %" fill="#0d9488" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <h3 className="text-sm muted mb-2">Avg response time per hour (ms)</h3>
            <div className="inset" style={{ height: 220 }}>
              <ResponsiveContainer>
                <LineChart data={hourly}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" minTickGap={30} />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="avg_ms" name="Avg ms" stroke="#7c3aed" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="text-sm muted mb-2">Status codes</h3>
          {data?.status_codes?.length ? (
            <table className="tbl">
              <tbody>
                {data.status_codes.map((c) => (
                  <tr key={c.code}>
                    <td className="mono text-xs">{c.code === 'error' ? 'No response (error / timeout)' : c.code}</td>
                    <td className="mono text-xs text-right">{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm muted">No data yet.</p>
          )}
        </div>
        <div>
          <h3 className="text-sm muted mb-2">Top errors</h3>
          {data?.top_errors?.length ? (
            <table className="tbl">
              <tbody>
                {data.top_errors.map((e) => (
                  <tr key={e.message}>
                    <td className="mono text-xs break-all">{e.message}</td>
                    <td className="mono text-xs text-right">{e.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm muted">No errors. 👍</p>
          )}
        </div>
      </div>
    </article>
  )
}
