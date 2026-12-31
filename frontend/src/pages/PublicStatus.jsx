import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { API_BASE, getPublicStatus } from '../lib/api'
import ThemeToggle from '../components/ThemeToggle'
import SubscribeBox from '../components/SubscribeBox'

const OVERALL = {
  operational: { label: 'All systems operational', pill: 'pill-ok' },
  degraded: { label: 'Some services are slow', pill: 'pill-warn' },
  partial_outage: { label: 'Partial outage', pill: 'pill-err' },
  major_outage: { label: 'Major outage', pill: 'pill-err' },
  no_data: { label: 'No data yet', pill: 'pill-paused' },
  maintenance: { label: 'Scheduled maintenance', pill: 'pill-info' },
}

const SERVICE = {
  operational: { label: 'Operational', pill: 'pill-ok' },
  degraded: { label: 'Degraded', pill: 'pill-warn' },
  down: { label: 'Down', pill: 'pill-err' },
  paused: { label: 'Paused', pill: 'pill-paused' },
  maintenance: { label: 'Maintenance', pill: 'pill-info' },
  unknown: { label: 'No recent data', pill: 'pill-paused' },
}

const barColor = (u) =>
  u == null ? 'var(--outline-variant)' : u >= 99 ? '#16a34a' : u >= 90 ? '#d97706' : '#dc2626'

const when = (d) => (d ? new Date(d).toLocaleString() : '')

export default function PublicStatus() {
  const { slug } = useParams()
  const [data, setData] = useState(null)
  const [problem, setProblem] = useState(null)   // 'missing' | 'busy' | 'error'

  // this link is meant for people who were given it, so keep it out of search engines
  useEffect(() => {
    const m = document.createElement('meta')
    m.name = 'robots'
    m.content = 'noindex, nofollow'
    document.head.appendChild(m)
    return () => m.remove()
  }, [])

  useEffect(() => {
    let alive = true
    const load = () =>
      getPublicStatus(slug)
        .then((d) => { if (alive) { setData(d); setProblem(null); document.title = d.title } })
        .catch((e) => alive && setProblem(e.status === 404 ? 'missing' : e.status === 429 ? 'busy' : 'error'))
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [slug])

  const shell = (children) => (
    <div className="min-h-screen" style={{ color: 'var(--text)' }}>
      <div className="max-w-3xl mx-auto px-6 py-10 flex flex-col gap-6">
        <div className="flex justify-end"><ThemeToggle /></div>
        {children}
        <p className="text-xs muted text-center pt-4">Powered by APIWatch</p>
      </div>
    </div>
  )

  if (problem === 'missing') {
    return shell(
      <section className="card card-indigo text-center" style={{ padding: 32 }}>
        <h1 className="text-xl font-semibold">Status page not found</h1>
        <p className="text-sm muted mt-2">This link is wrong, or the owner turned the page off.</p>
      </section>
    )
  }
  if (problem && !data) {
    return shell(
      <section className="card card-indigo text-center" style={{ padding: 32 }}>
        <h1 className="text-xl font-semibold">
          {problem === 'busy' ? 'Too many requests' : 'Could not load the status'}
        </h1>
        <p className="text-sm muted mt-2">Please try again in a minute.</p>
      </section>
    )
  }
  if (!data) return shell(<p className="muted text-center">Loading...</p>)

  const overall = OVERALL[data.overall] || OVERALL.no_data

  return shell(
    <>
      <header className="flex flex-col gap-3">
        {data.has_logo && (
          <img src={`${API_BASE}/public/status/${encodeURIComponent(slug)}/logo`} alt=""
            className="self-start" style={{ maxHeight: 64, maxWidth: 240 }} />
        )}
        <h1 className="text-3xl font-bold tracking-tight">{data.title}</h1>
        <div className="card card-indigo flex items-center justify-between gap-3" style={{ padding: 16 }}>
          <span className="font-semibold">{overall.label}</span>
          <span className={`pill ${overall.pill}`}>{overall.label}</span>
        </div>
      </header>

      {data.services.length === 0 ? (
        <section className="card card-teal" style={{ padding: 24 }}>
          <p className="text-sm muted">No services are shown on this page yet.</p>
        </section>
      ) : (
        <section className="flex flex-col gap-4">
          {data.services.map((s, i) => {
            const st = SERVICE[s.status] || SERVICE.unknown
            return (
              <article key={i} className="card card-teal flex flex-col gap-3" style={{ padding: 20 }}>
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-semibold">{s.name}</h2>
                  <span className={`pill ${st.pill}`}>{st.label}</span>
                </div>
                {s.description && <p className="text-sm muted">{s.description}</p>}
                <div className="flex gap-0.5" role="img"
                  aria-label={`Daily uptime for the last ${s.days.length} days`}>
                  {s.days.map((d) => (
                    <div key={d.date} className="flex-1 rounded-sm" style={{ height: 28, background: barColor(d.uptime) }}
                      title={`${d.date}: ${d.uptime == null ? 'no data' : `${d.uptime}% uptime`}`} />
                  ))}
                </div>
                <div className="flex justify-between text-xs muted">
                  <span>{s.days.length} days ago</span>
                  <span className="mono">{s.uptime_30d != null ? `${s.uptime_30d}% uptime` : 'No data'}</span>
                  <span>Today</span>
                </div>
              </article>
            )
          })}
        </section>
      )}

      {data.maintenance?.length > 0 && (
        <section className="card card-amber flex flex-col gap-3" style={{ padding: 20 }}>
          <h2 className="font-semibold">Scheduled maintenance</h2>
          <ul className="flex flex-col gap-2">
            {data.maintenance.map((m, k) => (
              <li key={k} className="inset flex flex-wrap items-center justify-between gap-2" style={{ padding: 12 }}>
                <div>
                  <p className="text-sm font-medium">{m.services.join(', ')}</p>
                  <p className="text-xs muted">{when(m.starts_at)} to {when(m.ends_at)}</p>
                </div>
                <span className={`pill ${m.active ? 'pill-info' : 'pill-warn'}`}>{m.active ? 'In progress' : 'Planned'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card card-pink flex flex-col gap-3" style={{ padding: 20 }}>
        <h2 className="font-semibold">Past incidents (14 days)</h2>
        {data.incidents.length === 0 ? (
          <p className="text-sm muted">No incidents in the last 14 days.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.incidents.map((i, k) => (
              <li key={k} className="inset flex flex-wrap items-center justify-between gap-2" style={{ padding: 12 }}>
                <div>
                  <p className="text-sm font-medium">{i.service}</p>
                  <p className="text-xs muted">
                    Started {when(i.started_at)}{i.resolved_at ? `, resolved ${when(i.resolved_at)}` : ''}
                  </p>
                </div>
                <span className={`pill ${i.ongoing ? 'pill-err' : 'pill-ok'}`}>{i.ongoing ? 'Ongoing' : 'Resolved'}</span>
                {i.updates?.length > 0 && (
                  <ul className="w-full flex flex-col gap-1 pt-2" style={{ borderTop: '1px solid var(--outline-variant)' }}>
                    {i.updates.map((u, n) => (
                      <li key={n} className="text-sm">
                        <span className="text-xs muted">{when(u.at)}</span> {u.message}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <SubscribeBox slug={slug} />

      <p className="text-xs muted text-center">
        Last updated {when(data.updated_at)}. This page refreshes every minute.
      </p>
      {data.footer && <p className="text-sm muted text-center">{data.footer}</p>}
    </>
  )
}
