import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import AddApiForm from '../components/AddApiForm'
import AddHeartbeatForm from '../components/AddHeartbeatForm'
import AddNetworkForm from '../components/AddNetworkForm'
import MonitorTools from '../components/MonitorTools'
import FindMonitors from '../components/FindMonitors'
import { describeTarget } from '../lib/target'
import { apiFetch, getQuota } from '../lib/api'

function statusOf(api, m) {
  if (!api.is_active) return { label: 'Paused', pill: 'pill-paused' }
  if (!m || !m.total_checks) return { label: 'No data', pill: 'pill-paused' }
  if (m.uptime_percent < 90) return { label: 'Down', pill: 'pill-err' }
  if (m.uptime_percent < 99 || m.avg_ms > 1500) return { label: 'Degraded', pill: 'pill-warn' }
  return { label: 'Up', pill: 'pill-ok' }
}

export default function UserApis() {
  const [apis, setApis] = useState([])
  const [metrics, setMetrics] = useState({})
  const [quota, setQuota] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  async function load() {
    try {
      const list = await apiFetch('/apis').then((r) => r.json())
      if (!Array.isArray(list)) return
      setApis(list)
      const entries = await Promise.all(
        list.map(async (a) => [a.id, await apiFetch(`/apis/${a.id}/metrics`).then((r) => r.json())])
      )
      setMetrics(Object.fromEntries(entries))
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }
  const loadQuota = () => getQuota().then(setQuota).catch(() => {})

  useEffect(() => {
    load()
    loadQuota()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">API Management</h1>
          <p className="text-[13px] muted">Add endpoints to monitor. Editing, pausing and deleting are handled by an administrator.</p>
        </div>
        {quota && quota.quota != null && (
          <span className="pill pill-plain text-sm" style={{ padding: '6px 14px' }}>
            APIs used: <b className="mono">{quota.used} / {quota.quota}</b>
          </span>
        )}
      </section>

      <AddApiForm onAdded={() => { load(); loadQuota() }} />

      <AddHeartbeatForm onAdded={() => { load(); loadQuota() }} />

      <AddNetworkForm onAdded={() => { load(); loadQuota() }} />

      <FindMonitors />

      <MonitorTools onChanged={() => { load(); loadQuota() }} />

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
        {loading ? (
          <p className="p-4 muted">Loading your APIs...</p>
        ) : apis.length === 0 ? (
          <p className="p-4 text-sm muted">No APIs yet. Add your first endpoint above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>API endpoint</th><th>Status</th><th>Interval</th><th>Uptime 24h</th><th>Avg 24h</th><th>Checks 24h</th><th>Added</th></tr>
              </thead>
              <tbody>
                {apis.map((a) => {
                  const m1 = metrics[a.id]?.['1h']
                  const m24 = metrics[a.id]?.['24h']
                  const s = statusOf(a, m1)
                  return (
                    <tr key={a.id}>
                      <td>
                        <Link to={`/apis/${a.id}`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                        <p className="mono text-xs muted break-all">{describeTarget(a)}</p>
                      </td>
                      <td><span className={`pill ${s.pill}`}>{s.label}</span></td>
                      <td className="mono text-xs">{a.interval_seconds}s</td>
                      <td className="mono text-xs">{m24?.uptime_percent != null ? `${m24.uptime_percent}%` : '-'}</td>
                      <td className="mono text-xs">{m24?.avg_ms != null ? `${Math.round(m24.avg_ms)}ms` : '-'}</td>
                      <td className="mono text-xs">{m24?.total_checks?.toLocaleString() ?? '-'}</td>
                      <td className="text-xs muted">{a.created_at ? new Date(a.created_at).toLocaleDateString() : '-'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </div>
  )
}
