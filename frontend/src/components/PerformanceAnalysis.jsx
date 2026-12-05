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

function Stat({ label, value }) {
  return (
    <div>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="font-semibold">{value ?? '-'}</p>
    </div>
  )
}

const ms = (v) => (v != null ? `${Math.round(v)} ms` : null)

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
    <div className="bg-white rounded-xl shadow p-4 mb-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold">Performance analysis</h2>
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

      {s && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <Stat label="Uptime" value={s.uptime_percent != null ? `${s.uptime_percent}%` : null} />
          <Stat label="Error rate" value={s.error_rate_percent != null ? `${s.error_rate_percent}%` : null} />
          <Stat label="Total checks" value={s.total_checks} />
          <Stat label="Avg" value={ms(s.avg_ms)} />
          <Stat label="Min" value={ms(s.min_ms)} />
          <Stat label="Median (P50)" value={ms(s.p50_ms)} />
          <Stat label="P95" value={ms(s.p95_ms)} />
          <Stat label="P99 / Max" value={s.p99_ms != null ? `${ms(s.p99_ms)} / ${ms(s.max_ms)}` : null} />
        </div>
      )}

      {hourly.length > 0 && (
        <div className="grid gap-6 md:grid-cols-2 mb-6">
          <div>
            <h3 className="text-sm text-gray-500 mb-2">Uptime % per hour</h3>
            <div style={{ width: '100%', height: 200 }}>
              <ResponsiveContainer>
                <BarChart data={hourly}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" minTickGap={30} />
                  <YAxis domain={[0, 100]} />
                  <Tooltip />
                  <Bar dataKey="uptime_percent" name="Uptime %" fill="#16a34a" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <h3 className="text-sm text-gray-500 mb-2">Avg response time per hour (ms)</h3>
            <div style={{ width: '100%', height: 200 }}>
              <ResponsiveContainer>
                <LineChart data={hourly}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" minTickGap={30} />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="avg_ms" name="Avg ms" stroke="#2563eb" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="text-sm text-gray-500 mb-2">Status codes</h3>
          {data?.status_codes?.length ? (
            <table className="w-full text-sm">
              <tbody>
                {data.status_codes.map((c) => (
                  <tr key={c.code} className="border-t">
                    <td className="py-1">
                      {c.code === 'error' ? 'No response (error / timeout)' : c.code}
                    </td>
                    <td className="text-right">{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-gray-500">No data yet.</p>
          )}
        </div>
        <div>
          <h3 className="text-sm text-gray-500 mb-2">Top errors</h3>
          {data?.top_errors?.length ? (
            <table className="w-full text-sm">
              <tbody>
                {data.top_errors.map((e) => (
                  <tr key={e.message} className="border-t">
                    <td className="py-1 break-all">{e.message}</td>
                    <td className="text-right pl-2">{e.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-gray-500">No errors. 👍</p>
          )}
        </div>
      </div>
    </div>
  )
}