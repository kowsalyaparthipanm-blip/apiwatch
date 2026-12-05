import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from 'recharts'
import { getAdminStats, getAdminReport } from '../lib/api'

const RANGES = [
  { label: '1h', hours: 1 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
]

function Card({ label, value, tone = 'text-gray-900' }) {
  return (
    <div className="bg-white rounded-xl shadow p-4">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-2xl font-bold ${tone}`}>{value ?? '-'}</p>
    </div>
  )
}

const uptimeTone = (u) =>
  u == null ? 'text-gray-500' : u < 90 ? 'text-red-600' : u < 99 ? 'text-yellow-600' : 'text-green-600'

export default function AdminOverview() {
  const [stats, setStats] = useState(null)
  const [report, setReport] = useState([])
  const [hours, setHours] = useState(24)
  const [error, setError] = useState('')

  useEffect(() => {
    const load = () => getAdminStats().then(setStats).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const load = () =>
      getAdminReport(hours).then((d) => setReport(d.apis)).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [hours])

  const chartData = report
    .filter((r) => r.avg_ms != null)
    .map((r) => ({ name: r.name, avg_ms: Math.round(r.avg_ms) }))

  return (
    <>
      {error && <p className="text-red-600 mb-4">{error}</p>}

      <div className="grid gap-4 grid-cols-2 md:grid-cols-4 mb-6">
        <Card label="Total users" value={stats?.total_users} />
        <Card label="Total APIs" value={stats ? `${stats.active_apis} / ${stats.total_apis} active` : null} />
        <Card
          label="Open incidents"
          value={stats?.open_incidents}
          tone={stats?.open_incidents > 0 ? 'text-red-600' : 'text-green-600'}
        />
        <Card label="Checks (24h)" value={stats?.checks_24h} />
        <Card
          label="System uptime (24h)"
          value={stats?.uptime_24h != null ? `${stats.uptime_24h}%` : null}
          tone={uptimeTone(stats?.uptime_24h)}
        />
        <Card
          label="Avg response (24h)"
          value={stats?.avg_ms_24h != null ? `${Math.round(stats.avg_ms_24h)} ms` : null}
        />
      </div>

      <div className="bg-white rounded-xl shadow p-4 mb-6 overflow-x-auto">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold">System report</h2>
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

        {chartData.length > 0 && (
          <div style={{ width: '100%', height: 220 }} className="mb-4">
            <ResponsiveContainer>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="avg_ms" name="Avg ms" fill="#2563eb" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {report.length === 0 ? (
          <p className="text-sm text-gray-500">No data yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-1">API</th><th>Owner</th><th>Checks</th>
                <th>Uptime</th><th>Avg</th><th>P95</th><th>Incidents</th>
              </tr>
            </thead>
            <tbody>
              {report.map((r) => (
                <tr key={r.api_id} className="border-t">
                  <td className="py-2">
                    <Link to={`/apis/${r.api_id}`} className="text-blue-600 hover:underline">
                      {r.name}
                    </Link>
                    {!r.is_active && <span className="ml-2 text-xs text-gray-400">(paused)</span>}
                  </td>
                  <td>{r.owner ?? '-'}</td>
                  <td>{r.total_checks}</td>
                  <td className={uptimeTone(r.uptime_percent)}>
                    {r.uptime_percent != null ? `${r.uptime_percent}%` : '-'}
                  </td>
                  <td>{r.avg_ms != null ? `${Math.round(r.avg_ms)} ms` : '-'}</td>
                  <td>{r.p95_ms != null ? `${Math.round(r.p95_ms)} ms` : '-'}</td>
                  <td className={r.incidents > 0 ? 'text-red-600' : ''}>{r.incidents}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}