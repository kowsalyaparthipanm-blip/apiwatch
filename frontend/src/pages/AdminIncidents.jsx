import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAllIncidents, getAllRules, getAdminApis, toggleRule } from '../lib/api'

const fmt = (d) => (d ? new Date(d).toLocaleString() : '-')

export default function AdminIncidents() {
  const [incidents, setIncidents] = useState([])
  const [rules, setRules] = useState([])
  const [apis, setApis] = useState([])
  const [error, setError] = useState(null)

  async function load() {
    try {
      const [i, r] = await Promise.all([getAllIncidents(), getAllRules()])
      setIncidents(i)
      setRules(r)
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    load()
    getAdminApis().then(setApis).catch(() => {})
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [])

  async function onToggle(r) {
    setError(null)
    try { await toggleRule(r.id); load() } catch (e) { setError(e.message) }
  }

  const apiMap = Object.fromEntries(apis.map((a) => [a.id, a]))
  const open = incidents.filter((i) => i.status === 'open').length

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Incidents &amp; Alerts</h1>
        <p className="text-[13px] muted">Platform-wide active incidents and configured alerting rules.</p>
      </div>
      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
        <header className="flex items-center gap-3 p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">Active &amp; recent incidents</h2>
          {open > 0 && <span className="pill pill-err">{open} open</span>}
        </header>
        {incidents.length === 0 ? (
          <p className="p-4 text-sm muted">No incidents. All good. 👍</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>Incident</th><th>API</th><th>Owner</th><th>Started</th><th>Resolved</th><th>Status</th></tr>
              </thead>
              <tbody>
                {incidents.map((i) => {
                  const a = apiMap[i.api_id]
                  return (
                    <tr key={i.id}>
                      <td className="font-medium">{i.reason}</td>
                      <td>
                        <Link to={`/apis/${i.api_id}`} className="text-brand-indigo hover:underline">
                          {a?.name ?? `API #${i.api_id}`}
                        </Link>
                      </td>
                      <td className="text-xs muted">{a?.owner ?? '-'}</td>
                      <td className="mono text-xs">{fmt(i.started_at)}</td>
                      <td className="mono text-xs">{fmt(i.resolved_at)}</td>
                      <td><span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </article>

      <article id="alert-rules" className="card card-teal overflow-hidden" style={{ padding: 0, scrollMarginTop: 90 }}>
        <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">Alert rules ({rules.length})</h2>
        </header>
        {rules.length === 0 ? (
          <p className="p-4 text-sm muted">No rules.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>API</th><th>Owner</th><th>Condition</th><th>Channel</th><th>State</th></tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link to={`/apis/${r.api_id}`} className="text-brand-indigo hover:underline">{r.api_name}</Link>
                    </td>
                    <td className="text-xs muted">{r.owner}</td>
                    <td className="mono text-xs">
                      {r.rule_type === 'down'
                        ? `${r.consecutive} consecutive failures`
                        : `latency > ${r.threshold_ms}ms for ${r.consecutive} checks`}
                    </td>
                    <td>{r.email_enabled ? 'Email' : 'None'}</td>
                    <td>
                      <button onClick={() => onToggle(r)} title="Click to enable / disable"
                        className={`pill ${r.is_active ? 'pill-ok' : 'pill-paused'}`}>
                        {r.is_active ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </>
  )
}
