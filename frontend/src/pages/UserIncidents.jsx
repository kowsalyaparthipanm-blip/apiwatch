import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  apiFetch, getAllIncidents, getIncidentStats, getRules, createRule, toggleRule, deleteRule, setRuleChannels,
} from '../lib/api'
import RuleTargets from '../components/RuleTargets'
import { fmtDuration, timeAgo } from '../lib/format'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'resolved', label: 'Resolved' },
]

function Metric({ label, value, note, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

const REMIND = [
  { v: 0, label: 'Off' }, { v: 15, label: 'Every 15 min' }, { v: 30, label: 'Every 30 min' },
  { v: 60, label: 'Every hour' }, { v: 180, label: 'Every 3 hours' }, { v: 360, label: 'Every 6 hours' },
  { v: 1440, label: 'Every day' },
]

const ruleText = (r) =>
  r.rule_type === 'down'
    ? `Down: ${r.consecutive} failed checks in a row`
    : `Slow: over ${r.threshold_ms}ms for ${r.consecutive} checks in a row`

function AddRule({ apis, onAdded }) {
  const [apiId, setApiId] = useState('')
  const [type, setType] = useState('down')
  const [threshold, setThreshold] = useState(1000)
  const [consecutive, setConsecutive] = useState(3)
  const [email, setEmail] = useState(true)
  const [remind, setRemind] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setErr(null)
    const id = Number(apiId || apis[0]?.id)
    const n = Number(consecutive)
    const ms = Number(threshold)
    if (!id) { setErr('Add an API first.'); return }
    if (!Number.isInteger(n) || n < 1 || n > 20) { setErr('Failed checks must be 1 to 20.'); return }
    if (type === 'slow' && (!Number.isInteger(ms) || ms < 1)) { setErr('Enter the slow limit in milliseconds.'); return }
    setBusy(true)
    try {
      await createRule({
        api_id: id, rule_type: type, consecutive: n, email_enabled: email,
        threshold_ms: type === 'slow' ? ms : null,
        remind_every_minutes: Number(remind) || null,
      })
      onAdded()
    } catch (e2) { setErr(e2.message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
      <label className="md:col-span-3 flex flex-col gap-1">
        <span className="label">API</span>
        <select className="field" value={apiId || apis[0]?.id || ''} onChange={(e) => setApiId(e.target.value)}>
          {apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label className="md:col-span-2 flex flex-col gap-1">
        <span className="label">Alert when</span>
        <select className="field" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="down">API is down</option>
          <option value="slow">API is slow</option>
        </select>
      </label>
      {type === 'slow' && (
        <label className="md:col-span-2 flex flex-col gap-1">
          <span className="label">Slower than (ms)</span>
          <input type="number" min={1} className="field" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        </label>
      )}
      <label className="md:col-span-2 flex flex-col gap-1">
        <span className="label">Checks in a row</span>
        <input type="number" min={1} max={20} className="field" value={consecutive} onChange={(e) => setConsecutive(e.target.value)} />
      </label>
      <label className="md:col-span-2 flex flex-col gap-1">
        <span className="label">Remind me</span>
        <select className="field" value={remind} onChange={(e) => setRemind(e.target.value)} aria-label="Remind me while the incident is open">
          {REMIND.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
        </select>
      </label>
      <label className="md:col-span-2 flex items-center gap-2 pb-2">
        <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)}
          style={{ accentColor: 'var(--primary, #4f46e5)', width: 16, height: 16 }} />
        <span className="text-sm">Email me</span>
      </label>
      <div className="md:col-span-1">
        <button disabled={busy || apis.length === 0} className="btn-primary w-full">{busy ? '...' : 'Add'}</button>
      </div>
      {err && <p className="md:col-span-12 text-sm" style={{ color: 'var(--err-fg)' }}>{err}</p>}
    </form>
  )
}

export default function UserIncidents() {
  const [incidents, setIncidents] = useState(null)
  const [stats, setStats] = useState(null)
  const [apis, setApis] = useState([])
  const [rules, setRules] = useState([])
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  async function loadIncidents() {
    try {
      const d = await getAllIncidents()
      setIncidents(Array.isArray(d) ? d : [])
      setError(null)
    } catch (e) { setError(e.message) }
    getIncidentStats(168).then(setStats).catch(() => {})
  }

  async function loadRules() {
    try {
      const list = await apiFetch('/apis').then((r) => r.json())
      if (!Array.isArray(list)) return
      setApis(list)
      const per = await Promise.all(list.map(async (a) => {
        const rs = await getRules(a.id).catch(() => [])
        return (Array.isArray(rs) ? rs : []).map((r) => ({ ...r, api_name: a.name }))
      }))
      setRules(per.flat())
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    loadIncidents()
    loadRules()
    const t = setInterval(loadIncidents, 15000)
    return () => clearInterval(t)
  }, [])

  const run = async (fn, msg) => {
    setError(null)
    setNotice(null)
    try { await fn(); if (msg) setNotice(msg); loadRules() } catch (e) { setError(e.message) }
  }

  const shown = (incidents || []).filter((i) => filter === 'all' || i.status === filter)

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Incidents &amp; Alerts</h1>
        <p className="text-[13px] muted">What went wrong with your APIs, and when you want to be told.</p>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {notice && <p style={{ color: 'var(--ok-fg)' }}>{notice}</p>}

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <Metric label="Open now" value={stats?.open_now} accent="pink"
          color={stats?.open_now ? 'var(--err-fg)' : undefined} note="Still happening" />
        <Metric label="Incidents (7 days)" value={stats?.total_in_window} accent="indigo" note="Started in the last week" />
        <Metric label="Resolved (7 days)" value={stats?.resolved_in_window} accent="teal" note="Back to normal" />
        <Metric label="Average time to fix" value={stats?.mttr_seconds != null ? fmtDuration(stats.mttr_seconds) : null}
          accent="amber" note="Start to resolved" />
      </section>

      <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
        <header className="p-4 flex flex-wrap items-center justify-between gap-3"
          style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <div>
            <h2 className="font-semibold">Incident history</h2>
            <p className="text-xs muted">An incident opens when one of your alert rules triggers and closes when the API recovers.</p>
          </div>
          <div className="flex gap-2">
            {FILTERS.map((f) => (
              <button key={f.key} onClick={() => setFilter(f.key)} className={`chip ${filter === f.key ? 'active' : ''}`}>{f.label}</button>
            ))}
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>API</th><th>What happened</th><th>Status</th><th>Started</th><th>Duration</th></tr></thead>
            <tbody>
              {incidents === null && <tr><td colSpan={5} className="muted">Loading...</td></tr>}
              {incidents !== null && shown.length === 0 && (
                <tr><td colSpan={5} className="text-sm muted">
                  {filter === 'all' ? 'No incidents yet. Good news.' : `No ${filter} incidents.`}
                </td></tr>
              )}
              {shown.map((i) => (
                <tr key={i.id}>
                  <td><Link to={`/apis/${i.api_id}`} className="font-medium text-brand-indigo hover:underline">{i.api_name}</Link></td>
                  <td className="text-sm" style={{ maxWidth: 320 }}>
                    {i.reason}
                    <Link to={`/incidents/${i.id}`} className="block text-xs underline mt-1" style={{ color: 'var(--info-fg)' }}>Details and updates</Link>
                  </td>
                  <td className="whitespace-nowrap">
                    <span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span>
                    {i.acknowledged_at && <span className="pill pill-info ml-2" title={`Seen by ${i.acknowledged_by}`}>Admin informed</span>}
                  </td>
                  <td className="text-xs muted whitespace-nowrap" title={new Date(i.started_at).toLocaleString()}>{timeAgo(i.started_at)}</td>
                  <td className="mono text-xs whitespace-nowrap">
                    {fmtDuration(i.duration_seconds)}{i.status === 'open' ? ' (ongoing)' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <article className="card card-teal flex flex-col gap-4">
        <header>
          <h2 className="font-semibold">Alert rules</h2>
          <p className="text-xs muted">Choose when an incident should open. With Email on, you get a mail when it opens and when it recovers. Reminders repeat the alert (at most 10 times) while it stays open and unacknowledged; they pause in quiet hours and maintenance.</p>
        </header>
        <AddRule apis={apis} onAdded={() => { setNotice('Rule added.'); loadRules() }} />
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>API</th><th>Rule</th><th>Email</th><th>Slack/Discord</th><th>Reminders</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rules.length === 0 && (
                <tr><td colSpan={7} className="text-sm muted">
                  {apis.length === 0 ? 'Add an API first, then create rules for it.' : 'No rules yet. Add one above.'}
                </td></tr>
              )}
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.api_name}</td>
                  <td className="text-sm">{ruleText(r)}</td>
                  <td>
                    <button className="btn-sm" aria-label={`Email for ${r.api_name}: ${r.email_enabled ? 'on' : 'off'}`}
                      onClick={() => run(() => setRuleChannels(r.id, { email_enabled: !r.email_enabled }))}>
                      {r.email_enabled ? 'On' : 'Off'}
                    </button>
                  </td>
                  <td>
                    <button className="btn-sm" aria-label={`Slack or Discord for ${r.api_name}: ${r.webhook_enabled ? 'on' : 'off'}`}
                      onClick={() => run(() => setRuleChannels(r.id, { webhook_enabled: !r.webhook_enabled }))}>
                      {r.webhook_enabled ? 'On' : 'Off'}
                    </button>
                    {r.webhook_enabled && <RuleTargets rule={r} />}
                  </td>
                  <td>
                    <select className="field" style={{ minWidth: 130 }} value={r.remind_every_minutes || 0}
                      aria-label={`Reminders for ${r.api_name}`}
                      onChange={(e) => run(() => setRuleChannels(r.id, { remind_every_minutes: Number(e.target.value) }))}>
                      {REMIND.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                    </select>
                  </td>
                  <td><span className={`pill ${r.is_active ? 'pill-ok' : 'pill-paused'}`}>{r.is_active ? 'Active' : 'Paused'}</span></td>
                  <td className="whitespace-nowrap">
                    <span className="flex gap-2">
                      <button className="btn-sm" onClick={() => run(() => toggleRule(r.id))}>{r.is_active ? 'Pause' : 'Resume'}</button>
                      <button className="btn-sm btn-sm-danger" onClick={() => {
                        if (window.confirm('Delete this rule? Its open incidents will be closed.')) run(() => deleteRule(r.id), 'Rule deleted.')
                      }}>Delete</button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  )
}
