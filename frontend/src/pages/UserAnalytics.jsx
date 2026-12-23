import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { downloadCsv, getAnalytics, getMyApis, prettyError } from '../lib/api'

const RANGES = [
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 168 },
  { label: '30 days', hours: 720 },
]
const COLORS = ['#4f46e5', '#db2777', '#0d9488', '#d97706', '#7c3aed', '#0891b2', '#65a30d', '#dc2626']

const fmt = (v, unit = '') => (v == null ? '-' : `${v}${unit}`)

export default function UserAnalytics() {
  const [hours, setHours] = useState(24)
  const [apiId, setApiId] = useState('')
  const [apis, setApis] = useState([])
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)   // { kind: 'ok' | 'err', text }

  useEffect(() => { getMyApis().then(setApis).catch(() => {}) }, [])

  useEffect(() => {
    let alive = true
    const load = () =>
      getAnalytics(hours, apiId || null)
        .then((d) => { if (alive) { setData(d); setError(null) } })
        .catch((e) => alive && setError(prettyError(e)))
    setData(null)
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [hours, apiId])

  async function download(kind) {
    setNote(null)
    setBusy(true)
    try {
      const r = await downloadCsv(hours, kind, apiId || null)
      setNote({ kind: 'ok', text: r.truncated ? 'Downloaded. Only the newest 50,000 checks are included.' : 'Downloaded.' })
    } catch (e) {
      setNote({ kind: 'err', text: prettyError(e) })
    } finally {
      setBusy(false)
    }
  }

  const label = (iso) => {
    const d = new Date(iso)
    return data?.bucket === 'day' ? d.toLocaleDateString([], { month: 'short', day: 'numeric' })
      : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  const colorOf = (i) => COLORS[i % COLORS.length]
  const rawTooLong = hours > 168

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Analytics & Reports</h1>
          <p className="text-[13px] muted">Uptime and response times of your own APIs.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {RANGES.map((r) => (
            <button key={r.hours} onClick={() => setHours(r.hours)}
              className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
          ))}
          <select className="field" style={{ width: 'auto' }} value={apiId}
            onChange={(e) => setApiId(e.target.value)} aria-label="Filter by API">
            <option value="">All APIs</option>
            {apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      </section>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>Error: {error}</p>}
      {!data && !error && <p className="muted">Loading...</p>}

      {data && data.apis.length === 0 && (
        <section className="card card-indigo flex flex-col items-start gap-3" style={{ padding: 24 }}>
          <h2 className="text-lg font-semibold">No data to report yet</h2>
          <p className="text-sm muted">Add an API and let it run for a while.</p>
          <Link to="/apis" className="btn-primary">Add an API</Link>
        </section>
      )}

      {data && data.apis.length > 0 && (
        <>
          <article className="card card-indigo flex flex-col gap-3" style={{ padding: 24 }}>
            <header className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold">Summary</h2>
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn-sm" disabled={busy} onClick={() => download('summary')}>Download summary (CSV)</button>
                <button className="btn-sm" disabled={busy || rawTooLong} onClick={() => download('checks')}
                  title={rawTooLong ? 'Every single check can be exported for up to 7 days' : undefined}>
                  Download all checks (CSV)
                </button>
              </div>
            </header>
            {note && <p className="text-sm" style={{ color: note.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{note.text}</p>}
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>API</th><th>Uptime</th><th>Avg</th><th>P95</th><th>Fastest</th><th>Slowest</th><th>Checks</th><th>Failed</th><th>Incidents</th></tr>
                </thead>
                <tbody>
                  {data.apis.map((a, i) => (
                    <tr key={a.id}>
                      <td className="font-medium">
                        <span className="inline-block rounded-full mr-2" style={{ width: 8, height: 8, background: colorOf(i) }} />
                        <Link to={`/apis/${a.id}`} className="hover:underline">{a.name}</Link>
                      </td>
                      <td className="mono text-xs">{fmt(a.uptime_percent, '%')}</td>
                      <td className="mono text-xs">{fmt(a.avg_ms, ' ms')}</td>
                      <td className="mono text-xs">{fmt(a.p95_ms, ' ms')}</td>
                      <td className="mono text-xs">{fmt(a.min_ms, ' ms')}</td>
                      <td className="mono text-xs">{fmt(a.max_ms, ' ms')}</td>
                      <td className="mono text-xs">{a.checks.toLocaleString()}</td>
                      <td className="mono text-xs">{a.failed.toLocaleString()}</td>
                      <td className="mono text-xs">{a.incidents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>

          {[['Average response time', data.latency, ' ms', ['auto', 'auto']], ['Uptime', data.uptime, '%', ['auto', 100]]].map(
            ([title, rows, unit, domain]) => (
              <article key={title} className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
                <h2 className="font-semibold">{title}</h2>
                {rows.length === 0 ? (
                  <p className="text-sm muted">No checks in this period.</p>
                ) : (
                  <div className="inset" style={{ height: 280 }}>
                    <ResponsiveContainer>
                      <LineChart data={rows}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="t" tickFormatter={label} minTickGap={30} />
                        <YAxis domain={domain} unit={unit.trim()} width={60} />
                        <Tooltip labelFormatter={(t) => new Date(t).toLocaleString()} formatter={(v) => [`${v}${unit}`]} />
                        <Legend />
                        {data.apis.map((a, i) => (
                          <Line key={a.id} type="monotone" dataKey={`a${a.id}`} name={a.name} stroke={colorOf(i)}
                            dot={false} connectNulls isAnimationActive={false} />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </article>
            )
          )}
          <p className="text-xs muted">
            Times are in your local time zone. Old checks are removed after the retention period set by your admin.
          </p>
        </>
      )}
    </div>
  )
}
