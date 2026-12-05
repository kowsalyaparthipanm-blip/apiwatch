import { useEffect, useState } from 'react'
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, Legend,
} from 'recharts'
import { getForecast } from '../lib/api'

const TREND = {
  degrading: { label: 'Degrading', cls: 'bg-red-100 text-red-700' },
  stable: { label: 'Stable', cls: 'bg-green-100 text-green-700' },
  improving: { label: 'Improving', cls: 'bg-blue-100 text-blue-700' },
}
const LEVEL = {
  low: 'text-green-600',
  medium: 'text-yellow-600',
  high: 'text-red-600',
}

const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export default function ForecastPanel({ apiId }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    const load = () =>
      getForecast(apiId)
        .then((x) => alive && setD(x))
        .catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [apiId])

  const chart = d?.ready
    ? [
        ...d.history.map((h) => ({ t: hm(h.time), actual: h.avg_ms })),
        ...d.forecast.map((f) => ({ t: hm(f.time), predicted: f.predicted_ms })),
      ]
    : []

  return (
    <div className="bg-white rounded-xl shadow p-4 mb-6">
      <h2 className="font-semibold mb-1">Prediction (next 1 hour)</h2>
      <p className="text-xs text-gray-500 mb-4">
        Linear trend model on the last 6 hours of response times.
      </p>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {d && !d.ready && (
        <p className="text-sm text-gray-500">
          Learning... {d.buckets} / {d.needed} time buckets collected (about 2 hours of data needed).
        </p>
      )}

      {d?.ready && (
        <>
          <div className="flex flex-wrap items-center gap-6 mb-4">
            <span className={`px-3 py-1 rounded-full text-sm font-medium ${TREND[d.trend].cls}`}>
              {TREND[d.trend].label} ({d.change_percent > 0 ? '+' : ''}{d.change_percent}%)
            </span>
            <div>
              <p className="text-xs text-gray-500">Predicted failure rate</p>
              <p className="font-semibold">{d.predicted_fail_percent}%</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Downtime risk</p>
              <p className={`font-semibold ${LEVEL[d.risk_level]}`}>
                {d.downtime_risk} / 100 ({d.risk_level})
              </p>
            </div>
          </div>

          <div style={{ width: '100%', height: 240 }}>
            <ResponsiveContainer>
              <LineChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="t" minTickGap={30} />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="actual" name="Actual (avg ms)" stroke="#2563eb" dot={false} connectNulls />
                <Line type="monotone" dataKey="predicted" name="Predicted" stroke="#f59e0b" strokeDasharray="5 5" dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </div>
  )
}