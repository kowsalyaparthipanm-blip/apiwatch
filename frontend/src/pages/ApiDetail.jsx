import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from 'recharts'
import { apiFetch } from '../lib/api'

const RANGES = [
  { label: '1h', hours: 1 },
  { label: '6h', hours: 6 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
]

export default function ApiDetail() {
  const { id } = useParams()
  const [api, setApi] = useState(null)
  const [history, setHistory] = useState([])
  const [hours, setHours] = useState(1)

  useEffect(() => {
    apiFetch(`/apis/${id}`).then((r) => r.json()).then(setApi)
  }, [id])

  useEffect(() => {
    let alive = true
    const load = () =>
      apiFetch(`/apis/${id}/history?hours=${hours}`)
        .then((r) => r.json())
        .then((d) => alive && Array.isArray(d) && setHistory(d))
    load()
    const t = setInterval(load, 10000)
    return () => { alive = false; clearInterval(t) }
  }, [id, hours])

  const data = history.map((h) => ({
    ...h,
    t: new Date(h.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }))
  const recent = [...history].reverse().slice(0, 15)

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <Link to="/" className="text-blue-600 hover:underline">← Back</Link>
      <h1 className="text-3xl font-bold mt-2">{api?.name}</h1>
      <p className="text-gray-500 mb-6 break-all">{api?.url}</p>

      <div className="bg-white rounded-xl shadow p-4 mb-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold">Response time (ms)</h2>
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
        <div style={{ width: '100%', height: 300 }}>
          <ResponsiveContainer>
            <LineChart data={data}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="t" minTickGap={30} />
              <YAxis />
              <Tooltip />
              <Line type="monotone" dataKey="response_time_ms" stroke="#2563eb" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow p-4">
        <h2 className="font-semibold mb-3">Recent checks</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="py-1">Time</th><th>Status</th><th>Time (ms)</th><th>Result</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((h, i) => (
              <tr key={i} className="border-t">
                <td className="py-1">{new Date(h.time).toLocaleTimeString()}</td>
                <td>{h.status_code ?? '-'}</td>
                <td>{h.response_time_ms != null ? Math.round(h.response_time_ms) : '-'}</td>
                <td className={h.success ? 'text-green-600' : 'text-red-600'}>
                  {h.success ? 'OK' : h.error_message}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}