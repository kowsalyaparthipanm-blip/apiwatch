import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAnomalies, getAnalysis } from '../lib/api'
import { listMyApis } from '../lib/userApi'
import { fmtClock, fmtDay, ms } from '../lib/status'

const RANGES = [
  { label: '24h', hours: 24 },
  { label: '3d', hours: 72 },
  { label: '7d', hours: 168 },
]
const PAGE = 30

// Turns the raw anomaly and hourly numbers into plain-English timeline events
function buildEvents(apiResults) {
  const events = []
  for (const { api, anomalies, analysis } of apiResults) {
    if (anomalies?.ready && anomalies.baseline_ms) {
      for (const a of anomalies.anomalies) {
        const ratio = a.response_time_ms / anomalies.baseline_ms
        events.push({
          key: `s-${api.id}-${a.time}`, kind: 'spike', time: a.time, api,
          text: `Responded in ${Math.round(a.response_time_ms)} ms, about ${ratio.toFixed(1)}x its normal ${Math.round(anomalies.baseline_ms)} ms.`,
        })
      }
    }
    for (const h of analysis?.hourly ?? []) {
      if (h.uptime_percent != null && h.uptime_percent < 99) {
        events.push({
          key: `d-${api.id}-${h.time}`, kind: 'dip', time: h.time, api,
          text: `Only ${h.uptime_percent}% of checks succeeded in this hour (${h.checks} checks).`,
        })
      }
    }
  }
  return events.sort((a, b) => new Date(b.time) - new Date(a.time))
}

function summarize({ api, analysis }) {
  const hourly = (analysis?.hourly ?? []).filter((h) => h.avg_ms != null)
  const slowest = hourly.length ? hourly.reduce((m, h) => (h.avg_ms > m.avg_ms ? h : m)) : null
  const worst = (analysis?.hourly ?? []).filter((h) => h.uptime_percent != null)
    .reduce((m, h) => (!m || h.uptime_percent < m.uptime_percent ? h : m), null)
  return { api, slowest, worst, topError: analysis?.top_errors?.[0] ?? null, summary: analysis?.summary }
}

export default function UserInsights() {
  const [hours, setHours] = useState(24)
  const [apiId, setApiId] = useState('all')
  const [apis, setApis] = useState([])
  const [results, setResults] = useState([])
  const [shown, setShown] = useState(PAGE)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    ;(async () => {
      try {
        const list = (await listMyApis()).filter((a) => a.is_active)
        const out = await Promise.all(list.map(async (api) => {
          const [anomalies, analysis] = await Promise.all([
            getAnomalies(api.id, hours).catch(() => null),
            getAnalysis(api.id, hours).catch(() => null),
          ])
          return { api, anomalies, analysis }
        }))
        if (!alive) return
        setApis(list)
        setResults(out)
        setError(null)
      } catch (e) { if (alive) setError(e.message) }
      finally { if (alive) setLoading(false) }
    })()
    return () => { alive = false }
  }, [hours])

  useEffect(() => setShown(PAGE), [hours, apiId])

  const visible = useMemo(
    () => results.filter((r) => apiId === 'all' || String(r.api.id) === apiId),
    [results, apiId],
  )
  const events = useMemo(() => buildEvents(visible), [visible])
  const summaries = useMemo(() => visible.map(summarize), [visible])

  // group events by calendar day
  const days = []
  for (const e of events.slice(0, shown)) {
    const label = fmtDay(e.time)
    const last = days[days.length - 1]
    if (last && last.label === label) last.items.push(e)
    else days.push({ label, items: [e] })
  }

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Insights</h1>
          <p className="text-[13px] muted">Unusual slowdowns and failures, in the order they happened.</p>
        </div>
        <div className="flex items-center gap-2">
          <select className="field" style={{ maxWidth: 200 }} value={apiId} onChange={(e) => setApiId(e.target.value)}>
            <option value="all">All APIs</option>
            {apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <div className="inline-flex gap-1">
            {RANGES.map((r) => (
              <button key={r.label} onClick={() => setHours(r.hours)}
                className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
            ))}
          </div>
        </div>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {loading && <p className="muted">Analysing...</p>}
      {!loading && apis.length === 0 && !error && <p className="muted">No active APIs yet.</p>}

      {summaries.length > 0 && (
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
          {summaries.map((s, i) => (
            <article key={s.api.id} className={`card card-${['indigo', 'pink', 'teal', 'amber'][i % 4]} flex flex-col gap-2`}>
              <header className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">{s.api.name}</h2>
                <Link to={`/apis/${s.api.id}#insights`} className="text-xs text-brand-indigo hover:underline">Full analysis</Link>
              </header>
              {!s.summary?.total_checks ? (
                <p className="text-sm muted">No checks in this period.</p>
              ) : (
                <ul className="text-sm flex flex-col gap-1" style={{ listStyle: 'disc', paddingLeft: 18 }}>
                  <li>Uptime {s.summary.uptime_percent}% over {s.summary.total_checks.toLocaleString()} checks.</li>
                  {s.slowest && <li>Slowest hour: {fmtClock(s.slowest.time)} on {fmtDay(s.slowest.time)} (average {ms(s.slowest.avg_ms)}).</li>}
                  {s.worst && s.worst.uptime_percent < 100 && (
                    <li>Least reliable hour: {fmtClock(s.worst.time)} on {fmtDay(s.worst.time)} ({s.worst.uptime_percent}% uptime).</li>
                  )}
                  {s.topError && <li>Most common error: {s.topError.message} ({s.topError.count} times).</li>}
                </ul>
              )}
            </article>
          ))}
        </section>
      )}

      <article className="card card-amber flex flex-col gap-4">
        <h2 className="font-semibold">Timeline</h2>
        {events.length === 0 ? (
          <p className="text-sm muted">
            {loading ? 'Loading...' : 'No unusual spikes or failures in this period. 👍'}
          </p>
        ) : (
          <>
            {days.map((d) => (
              <div key={d.label} className="flex flex-col gap-2">
                <p className="text-xs font-semibold muted uppercase tracking-wide">{d.label}</p>
                {d.items.map((e) => (
                  <div key={e.key} className="inset flex items-start gap-3" style={{ padding: 12 }}>
                    <span className="mono text-xs muted whitespace-nowrap pt-0.5">{fmtClock(e.time)}</span>
                    <span className={`pill ${e.kind === 'spike' ? 'pill-warn' : 'pill-err'}`}>
                      {e.kind === 'spike' ? 'Slow spike' : 'Failures'}
                    </span>
                    <p className="text-sm">
                      <Link to={`/apis/${e.api.id}`} className="font-medium text-brand-indigo hover:underline">{e.api.name}</Link>
                      {' '}{e.text}
                    </p>
                  </div>
                ))}
              </div>
            ))}
            {events.length > shown && (
              <button className="btn-sm self-start" onClick={() => setShown(shown + PAGE)}>
                Show more ({events.length - shown} remaining)
              </button>
            )}
          </>
        )}
      </article>
    </>
  )
}
