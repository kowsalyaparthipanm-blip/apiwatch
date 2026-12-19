import { useEffect, useState } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, ReferenceLine, Cell,
} from 'recharts'
import { getSla } from '../lib/api'

const RANGES = [
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
]

const STATUS = {
  met: { label: 'Goal met', pill: 'pill-ok' },
  at_risk: { label: 'At risk', pill: 'pill-warn' },
  breached: { label: 'Goal missed', pill: 'pill-err' },
  no_data: { label: 'No data yet', pill: 'pill-paused' },
}

function Stat({ label, value, hint, accent }) {
  return (
    <article className={`card card-${accent} flex flex-col justify-between gap-2`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold">{value ?? '-'}</span>
      {hint && <span className="text-xs muted">{hint}</span>}
    </article>
  )
}

const mins = (m) => (m >= 120 ? `${(m / 60).toFixed(1)} h` : `${Math.round(m * 10) / 10} min`)

export default function SlaPanel({ apiId }) {
  const [days, setDays] = useState(30)
  const [sla, setSla] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      getSla(apiId, days)
        .then((d) => { if (alive) { setSla(d); setError(null) } })
        .catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [apiId, days])

  if (error) return <p style={{ color: 'var(--err-fg)' }}>Error: {error}</p>
  if (!sla) return <p className="muted">Loading SLA...</p>

  const st = STATUS[sla.status]
  const b = sla.budget
  const used = b.used_percent
  const barColor = used == null ? 'var(--outline)' : used >= 100 ? 'var(--err-fg)' : used >= 80 ? 'var(--warn-fg)' : 'var(--ok-fg)'
  const data = sla.daily.map((d) => ({
    day: d.day.slice(5),
    uptime: d.uptime_percent,
    failed: d.failed,
    total: d.total,
  }))
  const lowest = data.length ? Math.min(...data.map((d) => d.uptime)) : 100
  const floor = Math.max(0, Math.floor(Math.min(lowest, sla.target) - 1))

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold">SLA & error budget</h2>
          <span className={`pill ${st.pill}`}>{st.label}</span>
        </div>
        <div className="inline-flex gap-1">
          {RANGES.map((r) => (
            <button key={r.label} onClick={() => setDays(r.days)}
              className={`chip ${days === r.days ? 'active' : ''}`}>{r.label}</button>
          ))}
        </div>
      </section>

      {sla.status === 'no_data' ? (
        <section className="card card-indigo" style={{ padding: 24 }}>
          <p className="text-sm muted">
            No checks in the last {days} days yet. Once this API has been checked, its uptime and
            error budget appear here.
          </p>
        </section>
      ) : (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
            <Stat label={`Uptime, last ${days}d`} value={`${sla.uptime_percent}%`}
              hint={`Goal: ${sla.target}%`} accent="indigo" />
            <Stat label="Error budget left" value={`${b.remaining_percent}%`}
              hint={used >= 100 ? 'Budget used up' : `${used}% used`} accent="teal" />
            <Stat label="Failed checks" value={sla.failed_checks.toLocaleString()}
              hint={`of ${sla.total_checks.toLocaleString()} checks`} accent="pink" />
            <Stat label="Estimated downtime" value={mins(b.est_downtime_minutes)}
              hint={`Goal allows about ${mins(b.allowed_downtime_minutes)}`} accent="amber" />
          </section>

          <article className="card card-indigo flex flex-col gap-3" style={{ padding: 24 }}>
            <header className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">Error budget</h3>
              <span className="mono text-sm" style={{ color: barColor }}>{used}% used</span>
            </header>
            <div className="w-full rounded-full overflow-hidden" style={{ height: 12, background: 'var(--surface-elevated)' }}
              role="progressbar" aria-valuenow={Math.min(100, used)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${Math.min(100, used)}%`, height: '100%', background: barColor }} />
            </div>
            <p className="text-xs muted">
              A goal of {sla.target}% allows about {b.allowed_failures} failed checks (roughly {mins(b.allowed_downtime_minutes)} of
              downtime) over this period. Once the budget is used up, the goal is missed.
            </p>
          </article>

          <article className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
            <h3 className="font-semibold">Daily uptime</h3>
            <div className="inset" style={{ height: 280 }}>
              <ResponsiveContainer>
                <BarChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="day" minTickGap={20} />
                  <YAxis domain={[floor, 100]} unit="%" width={55} />
                  <Tooltip formatter={(v, n, p) => [`${v}% (${p.payload.failed} failed of ${p.payload.total})`, 'Uptime']} />
                  <ReferenceLine y={sla.target} stroke="#4f46e5" strokeDasharray="5 4"
                    label={{ value: `Goal ${sla.target}%`, position: 'insideTopRight', fontSize: 11 }} />
                  <Bar dataKey="uptime" radius={[3, 3, 0, 0]}>
                    {data.map((d, i) => (
                      <Cell key={i} fill={d.uptime < sla.target ? '#dc2626' : '#16a34a'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs muted">
              Red days are below the goal.
              {sla.data_since && <> Data starts {new Date(sla.data_since).toLocaleDateString()}.</>}
              {' '}Old checks are removed after the retention period set by your admin.
            </p>
          </article>
        </>
      )}
    </div>
  )
}
