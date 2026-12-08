import { useEffect, useState } from 'react'
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, Legend,
} from 'recharts'
import { getForecast } from '../lib/api'

const TREND = {
  degrading: { label: 'Degrading', pill: 'pill-err' },
  stable: { label: 'Stable', pill: 'pill-ok' },
  improving: { label: 'Improving', pill: 'pill-info' },
}
const LEVEL_COLOR = { low: 'var(--ok-fg)', medium: 'var(--warn-fg)', high: 'var(--err-fg)' }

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
    <article className="card card-amber flex flex-col gap-4" style={{ padding: 24 }}>
      <header>
        <h2 className="font-semibold">Prediction (next 1 hour)</h2>
        <p className="text-xs muted">Linear trend model on the last 6 hours of response times.</p>
      </header>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}

      {d && !d.ready && (
        <p className="text-sm muted">
          Learning... {d.buckets} / {d.needed} time buckets collected (about 2 hours of data needed).
        </p>
      )}

      {d?.ready && (
        <>
          <div className="flex flex-wrap items-center gap-6">
            <span className={`pill ${TREND[d.trend].pill}`}>
              {TREND[d.trend].label} ({d.change_percent > 0 ? '+' : ''}{d.change_percent}%)
            </span>
            <div>
              <p className="text-xs muted">Predicted failure rate</p>
              <p className="mono font-semibold">{d.predicted_fail_percent}%</p>
            </div>
            <div>
              <p className="text-xs muted">Downtime risk</p>
              <p className="mono font-semibold" style={{ color: LEVEL_COLOR[d.risk_level] }}>
                {d.downtime_risk} / 100 ({d.risk_level})
              </p>
            </div>
          </div>

          <div className="inset" style={{ height: 250 }}>
            <ResponsiveContainer>
              <LineChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="t" minTickGap={30} />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="actual" name="Actual (avg ms)" stroke="#4f46e5" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="predicted" name="Predicted" stroke="#d97706" strokeWidth={2} strokeDasharray="5 5" dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </article>
  )
}
