import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart, Bar, Cell, ResponsiveContainer, Tooltip, YAxis } from 'recharts'
import { getLive } from '../lib/api'
import { timeAgo } from '../lib/format'

const POLL_MS = 5000

function Spark({ points }) {
  if (!points.length) return <p className="text-xs muted" style={{ height: 56 }}>No checks in the last 2 hours.</p>
  const data = points.map((p) => ({ ms: p.ok ? Math.round(p.ms) : 0, ok: p.ok, time: p.time, code: p.code }))
  return (
    <div style={{ height: 56 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <YAxis hide domain={[0, 'dataMax']} />
          <Tooltip cursor={false}
            formatter={(v, n, p) => [p.payload.ok ? `${v} ms` : `Failed${p.payload.code ? ` (HTTP ${p.payload.code})` : ''}`, '']}
            labelFormatter={(_, pl) => (pl?.[0] ? new Date(pl[0].payload.time).toLocaleTimeString() : '')} />
          <Bar dataKey={(d) => (d.ok ? d.ms : 1)} radius={[2, 2, 0, 0]} isAnimationActive={false}>
            {data.map((d, i) => <Cell key={i} fill={d.ok ? '#16a34a' : '#dc2626'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export default function UserRealtime() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [paused, setPaused] = useState(false)
  const [updated, setUpdated] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (paused) return
    let alive = true
    const load = () =>
      getLive()
        .then((d) => { if (alive) { setData(d); setError(null); setUpdated(Date.now()) } })
        .catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, POLL_MS)
    return () => { alive = false; clearInterval(t) }
  }, [paused])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const ago = updated ? Math.max(0, Math.round((now - updated) / 1000)) : null

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Real-Time</h1>
          <p className="text-[13px] muted">The latest checks of your APIs. Refreshes every 5 seconds.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs muted" aria-live="polite">
            {paused ? 'Paused' : ago == null ? 'Loading...' : `Updated ${ago}s ago`}
          </span>
          <button className="btn-sm" onClick={() => setPaused(!paused)}>{paused ? 'Resume' : 'Pause'}</button>
        </div>
      </section>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>Error: {error}</p>}
      {!data && !error && <p className="muted">Loading...</p>}

      {data && data.apis.length === 0 && (
        <section className="card card-indigo flex flex-col items-start gap-3" style={{ padding: 24 }}>
          <h2 className="text-lg font-semibold">Nothing to watch yet</h2>
          <p className="text-sm muted">Add an API and its checks will appear here live.</p>
          <Link to="/apis" className="btn-primary">Add an API</Link>
        </section>
      )}

      {data && data.apis.length > 0 && (
        <>
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {data.apis.map((a) => {
              const last = a.last
              const status = !a.is_active ? ['Paused', 'pill-paused']
                : !last ? ['No data yet', 'pill-paused']
                : last.ok ? ['Up', 'pill-ok'] : ['Failing', 'pill-err']
              return (
                <article key={a.id} className="card card-teal flex flex-col gap-3">
                  <header className="flex items-center justify-between gap-2">
                    <Link to={`/apis/${a.id}`} className="font-semibold hover:underline">{a.name}</Link>
                    <span className={`pill ${status[1]}`}>{status[0]}</span>
                  </header>
                  <div className="flex items-baseline gap-3">
                    <span className="mono text-2xl font-semibold">
                      {last ? (last.ok ? `${Math.round(last.ms)} ms` : '-') : '-'}
                    </span>
                    <span className="text-xs muted">{last ? `checked ${timeAgo(last.time)}` : ''}</span>
                  </div>
                  {last && !last.ok && (
                    <p className="text-xs" style={{ color: 'var(--err-fg)' }}>{last.error || `HTTP ${last.code}`}</p>
                  )}
                  <Spark points={a.recent} />
                </article>
              )
            })}
          </section>

          <article className="card card-indigo flex flex-col gap-3" style={{ padding: 24 }}>
            <h2 className="font-semibold">Latest checks</h2>
            {data.feed.length === 0 ? (
              <p className="text-sm muted">No checks in the last 2 hours.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Time</th><th>API</th><th>Result</th><th>Status</th><th>Response</th><th>Error</th></tr></thead>
                  <tbody>
                    {data.feed.map((f, i) => (
                      <tr key={`${f.api_id}-${f.time}-${i}`}>
                        <td className="mono text-xs whitespace-nowrap">{new Date(f.time).toLocaleTimeString()}</td>
                        <td className="font-medium">{f.api_name}</td>
                        <td><span className={`pill ${f.ok ? 'pill-ok' : 'pill-err'}`}>{f.ok ? 'Up' : 'Failed'}</span></td>
                        <td className="mono text-xs">{f.code ?? '-'}</td>
                        <td className="mono text-xs">{f.ok ? `${Math.round(f.ms)} ms` : '-'}</td>
                        <td className="text-xs muted">{f.error || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </>
      )}
    </div>
  )
}
