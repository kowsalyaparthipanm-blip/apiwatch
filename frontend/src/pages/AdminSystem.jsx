import { useEffect, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts'
import { getSystemHealth } from '../lib/api'

const fmtBytes = (b) => {
  if (b == null) return '-'
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

const fmtUptime = (s) => {
  if (s == null) return '-'
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}

const ago = (iso) => {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`
}

function Metric({ label, value, note, accent, pill }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      {pill ? <span className={`pill ${pill.cls} self-start`}>{pill.text}</span>
        : <span className="mono text-xl font-semibold">{value ?? '-'}</span>}
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function AdminSystem() {
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      getSystemHealth().then((x) => alive && (setD(x), setError(null))).catch((e) => alive && setError(e.message))
    load()
    const t = setInterval(load, 10000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const chart = (d?.database.per_day || []).map((r) => ({
    day: new Date(r.day).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    checks: r.checks,
    failures: r.failures,
  }))

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">System Health</h1>
          <p className="text-[13px] muted">Status of the monitoring engine, database, and email delivery. Refreshes every 10 seconds.</p>
        </div>
        {d && (
          <span className={`pill ${d.checker.running ? 'pill-ok' : 'pill-err'}`} style={{ padding: '4px 12px' }}>
            {d.checker.running ? 'Checker running' : 'Checker stalled'}
          </span>
        )}
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      {d && (
        <>
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
            <Metric label="Checker" accent="indigo"
              pill={{ cls: d.checker.running ? 'pill-ok' : 'pill-err', text: d.checker.running ? 'Running' : 'Stalled' }}
              note={`Last loop ${ago(d.checker.last_loop)}`} />
            <Metric label="Last API check" accent="pink" value={ago(d.checker.last_check)}
              note={`${d.checker.checks_since_start.toLocaleString()} checks since restart`} />
            <Metric label="Backend uptime" accent="teal" value={fmtUptime(d.checker.uptime_seconds)}
              note="Since last restart" />
            <Metric label="Monitored APIs" accent="amber" value={`${d.apis.active} / ${d.apis.total}`}
              note="Active / total" />
          </section>

          {d.checker.last_error && (
            <div className="banner banner-err">
              <span className="material-symbols-outlined" style={{ color: 'var(--accent)' }}>error</span>
              <p className="text-sm"><b>Last checker error:</b> <span className="mono">{d.checker.last_error}</span></p>
            </div>
          )}

          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <article className="lg:col-span-7 card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
              <header className="flex items-center justify-between">
                <h2 className="font-semibold">Checks per day (last 7 days)</h2>
                <span className="mono text-xs muted">{d.database.checks_last_hour.toLocaleString()} in the last hour</span>
              </header>
              <div className="inset" style={{ height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={chart}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="day" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="checks" name="Checks" fill="#4f46e5" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="failures" name="Failures" fill="#dc2626" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>

            <div className="lg:col-span-5 flex flex-col gap-6">
              <article className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
                <h2 className="font-semibold">Database</h2>
                <dl className="grid grid-cols-2 gap-y-3 text-sm">
                  <dt className="muted">Size on disk</dt><dd className="mono text-right">{fmtBytes(d.database.size_bytes)}</dd>
                  <dt className="muted">Total check rows</dt><dd className="mono text-right">{d.database.total_checks.toLocaleString()}</dd>
                  <dt className="muted">Oldest check</dt>
                  <dd className="mono text-right text-xs">{d.database.oldest_check ? new Date(d.database.oldest_check).toLocaleDateString() : '-'}</dd>
                </dl>
              </article>

              <article className="card card-pink flex flex-col gap-3" style={{ padding: 24 }}>
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold">Email delivery</h2>
                  <span className={`pill ${d.email.configured ? 'pill-ok' : 'pill-warn'}`}>
                    {d.email.configured ? 'SMTP configured' : 'SMTP not configured'}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-y-3 text-sm">
                  <dt className="muted">Sent (since restart)</dt><dd className="mono text-right">{d.email.sent}</dd>
                  <dt className="muted">Failed</dt>
                  <dd className="mono text-right" style={d.email.failed ? { color: 'var(--err-fg)' } : undefined}>{d.email.failed}</dd>
                  <dt className="muted">Last sent</dt><dd className="mono text-right text-xs">{ago(d.email.last_sent_at)}</dd>
                </dl>
                {d.email.last_error && (
                  <p className="text-xs rounded-lg px-3 py-2 mono break-all" style={{ background: 'var(--err-bg)', color: 'var(--err-fg)' }}>
                    {d.email.last_error}
                  </p>
                )}
              </article>
            </div>
          </section>
        </>
      )}
    </>
  )
}
