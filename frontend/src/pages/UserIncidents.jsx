import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  getAllIncidents, getIncidentStats, getRules, createRule, toggleRule, deleteRule,
} from '../lib/api'
import { listMyApis } from '../lib/userApi'
import { fmtDateTime } from '../lib/status'
import { fmtDuration } from '../lib/format'

const RANGES = [
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
  { label: '30d', hours: 720 },
]
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'resolved', label: 'Resolved' },
]

function StatCard({ label, value, hint, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col justify-between gap-2`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      {hint && <span className="text-xs muted">{hint}</span>}
    </article>
  )
}

const describe = (r) =>
  r.rule_type === 'down'
    ? `${r.consecutive} failed checks in a row`
    : `Response time above ${r.threshold_ms} ms for ${r.consecutive} checks`

export default function UserIncidents() {
  const [incidents, setIncidents] = useState([])
  const [stats, setStats] = useState(null)
  const [apis, setApis] = useState([])
  const [rules, setRules] = useState([])   // [{ ...rule, api_name }]
  const [hours, setHours] = useState(168)
  const [filter, setFilter] = useState('all')
  const [form, setForm] = useState({ api_id: '', rule_type: 'down', consecutive: 3, threshold_ms: 1000, email_enabled: true })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function loadRules(list) {
    const all = await Promise.all(list.map((a) =>
      getRules(a.id).then((rs) => rs.map((r) => ({ ...r, api_name: a.name }))).catch(() => [])))
    setRules(all.flat())
  }

  async function load() {
    try {
      const [inc, st, list] = await Promise.all([getAllIncidents(), getIncidentStats(hours), listMyApis()])
      setIncidents(inc)
      setStats(st)
      setApis(list)
      setForm((f) => (f.api_id || !list.length ? f : { ...f, api_id: String(list[0].id) }))
      await loadRules(list)
      setError(null)
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [hours])

  async function addRule(e) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await createRule({
        api_id: Number(form.api_id),
        rule_type: form.rule_type,
        consecutive: Number(form.consecutive),
        threshold_ms: form.rule_type === 'slow' ? Number(form.threshold_ms) : null,
        email_enabled: form.email_enabled,
      })
      await loadRules(apis)
    } catch (ex) { setError(ex.message) }
    finally { setBusy(false) }
  }

  async function onToggle(r) {
    try { await toggleRule(r.id); await loadRules(apis) } catch (ex) { setError(ex.message) }
  }
  async function onDelete(r) {
    if (!window.confirm('Delete this alert rule?')) return
    try { await deleteRule(r.id); await loadRules(apis) } catch (ex) { setError(ex.message) }
  }

  const rangeLabel = RANGES.find((r) => r.hours === hours)?.label
  const shown = incidents.filter((i) => filter === 'all' || i.status === filter)

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Incidents &amp; Alerts</h1>
          <p className="text-[13px] muted">What went wrong with your APIs, and when you get alerted.</p>
        </div>
        <div className="inline-flex gap-1">
          {RANGES.map((r) => (
            <button key={r.label} onClick={() => setHours(r.hours)}
              className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
          ))}
        </div>
      </div>
      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <StatCard label="Open now" accent="pink" value={stats?.open_now}
          color={stats?.open_now > 0 ? 'var(--err-fg)' : 'var(--ok-fg)'} />
        <StatCard label={`Incidents (${rangeLabel})`} accent="amber" value={stats?.total_in_window} />
        <StatCard label={`Resolved (${rangeLabel})`} accent="teal" value={stats?.resolved_in_window} />
        <StatCard label={`Average fix time (${rangeLabel})`} accent="indigo" value={fmtDuration(stats?.mttr_seconds)} />
      </section>

      <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
        <header className="flex flex-wrap items-center gap-3 p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">Incidents</h2>
          <div className="inline-flex gap-1 sm:ml-auto">
            {FILTERS.map((f) => (
              <button key={f.key} onClick={() => setFilter(f.key)}
                className={`chip ${filter === f.key ? 'active' : ''}`}>{f.label}</button>
            ))}
          </div>
        </header>
        {shown.length === 0 ? (
          <p className="p-4 text-sm muted">{incidents.length === 0 ? 'No incidents yet. 👍' : 'No incidents match this filter.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>What happened</th><th>API</th><th>Started</th><th>Duration</th><th>Status</th></tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.id}>
                    <td className="font-medium">{i.reason}</td>
                    <td><Link to={`/apis/${i.api_id}`} className="text-brand-indigo hover:underline">{i.api_name}</Link></td>
                    <td className="mono text-xs">{fmtDateTime(i.started_at)}</td>
                    <td className="mono text-xs">{fmtDuration(i.duration_seconds)}{i.status === 'open' ? ' (ongoing)' : ''}</td>
                    <td>
                      <div className="flex flex-col gap-1 items-start">
                        <span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span>
                        {i.acknowledged_at && <span className="text-xs muted">Seen by admin</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>

      <article className="card card-teal flex flex-col gap-4">
        <h2 className="font-semibold">Alert rules</h2>
        <p className="text-sm muted">A rule opens an incident (and emails you) when its condition is met.</p>

        {apis.length === 0 ? (
          <p className="text-sm muted">Add an API first, then create alert rules for it.</p>
        ) : (
          <form onSubmit={addRule} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <label className="md:col-span-3 flex flex-col gap-1">
              <span className="label">API</span>
              <select className="field" value={form.api_id} onChange={(e) => setForm({ ...form, api_id: e.target.value })}>
                {apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="md:col-span-2 flex flex-col gap-1">
              <span className="label">Alert when</span>
              <select className="field" value={form.rule_type} onChange={(e) => setForm({ ...form, rule_type: e.target.value })}>
                <option value="down">API is down</option>
                <option value="slow">API is slow</option>
              </select>
            </label>
            {form.rule_type === 'slow' && (
              <label className="md:col-span-2 flex flex-col gap-1">
                <span className="label">Slower than (ms)</span>
                <input type="number" min="1" className="field" value={form.threshold_ms}
                  onChange={(e) => setForm({ ...form, threshold_ms: e.target.value })} />
              </label>
            )}
            <label className="md:col-span-2 flex flex-col gap-1">
              <span className="label">In a row</span>
              <input type="number" min="1" max="20" className="field" value={form.consecutive}
                onChange={(e) => setForm({ ...form, consecutive: e.target.value })} />
            </label>
            <label className="md:col-span-2 flex items-center gap-2 pb-2">
              <input type="checkbox" checked={form.email_enabled}
                onChange={(e) => setForm({ ...form, email_enabled: e.target.checked })} />
              <span className="text-sm">Email me</span>
            </label>
            <div className="md:col-span-1">
              <button className="btn-primary w-full" disabled={busy}>Add</button>
            </div>
          </form>
        )}

        {rules.length > 0 && (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>API</th><th>Condition</th><th>Email</th><th>State</th><th className="text-right">Action</th></tr></thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td>{r.api_name}</td>
                    <td className="text-sm">{describe(r)}</td>
                    <td>{r.email_enabled ? 'Yes' : 'No'}</td>
                    <td>
                      <button onClick={() => onToggle(r)} title="Click to enable / disable"
                        className={`pill ${r.is_active ? 'pill-ok' : 'pill-paused'}`}>
                        {r.is_active ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                    <td className="text-right"><button className="btn-sm btn-sm-danger" onClick={() => onDelete(r)}>Delete</button></td>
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
