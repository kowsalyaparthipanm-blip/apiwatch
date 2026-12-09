import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Modal from '../components/Modal'
import {
  getAllIncidents, getAllRules, toggleRule,
  getIncidentStats, ackIncident, getIncidentNotes, addIncidentNote,
} from '../lib/api'
import { fmtDuration } from '../lib/format'

const fmt = (d) => (d ? new Date(d).toLocaleString() : '-')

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

// Notes dialog for one incident (admin only)
function NotesModal({ incident, onClose, onChanged }) {
  const [notes, setNotes] = useState([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const load = () =>
    getIncidentNotes(incident.id).then(setNotes).catch((e) => setError(e.message))

  useEffect(() => { load() }, [incident.id])

  async function submit(e) {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    try {
      await addIncidentNote(incident.id, text.trim())
      setText('')
      await load()
      onChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Notes - incident #${incident.id}`} onClose={onClose}>
      <p className="text-sm muted">{incident.reason}</p>

      <div className="flex flex-col gap-2 overflow-y-auto" style={{ maxHeight: 260 }}>
        {notes.length === 0 ? (
          <p className="text-sm muted">No notes yet. Add what you checked or what fixed it.</p>
        ) : (
          notes.map((n) => (
            <div key={n.id} className="inset" style={{ padding: 12 }}>
              <p className="text-sm" style={{ whiteSpace: 'pre-wrap' }}>{n.body}</p>
              <p className="text-xs muted mt-1">{n.author} &middot; {fmt(n.created_at)}</p>
            </div>
          ))
        )}
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <form onSubmit={submit} className="flex flex-col gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="field"
          rows={3}
          maxLength={2000}
          placeholder="Add a note (root cause, action taken, follow-up...)"
        />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Close</button>
          <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>
            {busy ? 'Saving...' : 'Add note'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default function AdminIncidents() {
  const [incidents, setIncidents] = useState([])
  const [rules, setRules] = useState([])
  const [stats, setStats] = useState(null)
  const [hours, setHours] = useState(168)
  const [filter, setFilter] = useState('all')
  const [notesFor, setNotesFor] = useState(null)
  const [error, setError] = useState(null)

  async function load() {
    try {
      const [i, r, s] = await Promise.all([getAllIncidents(), getAllRules(), getIncidentStats(hours)])
      setIncidents(i)
      setRules(r)
      setStats(s)
      setError(null)
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [hours])

  async function onToggle(r) {
    setError(null)
    try { await toggleRule(r.id); load() } catch (e) { setError(e.message) }
  }

  async function onAck(i) {
    setError(null)
    try { await ackIncident(i.id); load() } catch (e) { setError(e.message) }
  }

  const open = incidents.filter((i) => i.status === 'open').length
  const shown = incidents.filter((i) => filter === 'all' || i.status === filter)
  const rangeLabel = RANGES.find((r) => r.hours === hours)?.label

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Incidents &amp; Alerts</h1>
          <p className="text-[13px] muted">Platform-wide incidents, response times and configured alerting rules.</p>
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
        <StatCard label="Open now" value={stats?.open_now} accent="pink"
          color={stats?.open_now > 0 ? 'var(--err-fg)' : 'var(--ok-fg)'} />
        <StatCard label="Unacknowledged" value={stats?.unacknowledged_open} accent="amber"
          color={stats?.unacknowledged_open > 0 ? 'var(--warn-fg)' : undefined} />
        <StatCard label={`MTTR (${rangeLabel})`} value={fmtDuration(stats?.mttr_seconds)} accent="indigo"
          hint={stats ? `${stats.resolved_in_window} resolved of ${stats.total_in_window}` : null} />
        <StatCard label={`MTTA (${rangeLabel})`} value={fmtDuration(stats?.mtta_seconds)} accent="teal"
          hint="Mean time to acknowledge" />
      </section>

      <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
        <header className="flex flex-wrap items-center gap-3 p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">Active &amp; recent incidents</h2>
          {open > 0 && <span className="pill pill-err">{open} open</span>}
          <div className="inline-flex gap-1 sm:ml-auto">
            {FILTERS.map((f) => (
              <button key={f.key} onClick={() => setFilter(f.key)}
                className={`chip ${filter === f.key ? 'active' : ''}`}>{f.label}</button>
            ))}
          </div>
        </header>
        {shown.length === 0 ? (
          <p className="p-4 text-sm muted">
            {incidents.length === 0 ? 'No incidents. All good. 👍' : 'No incidents match this filter.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Incident</th><th>API</th><th>Owner</th><th>Started</th>
                  <th>Duration</th><th>Status</th><th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.id}>
                    <td className="font-medium">{i.reason}</td>
                    <td>
                      <Link to={`/apis/${i.api_id}`} className="text-brand-indigo hover:underline">
                        {i.api_name ?? `API #${i.api_id}`}
                      </Link>
                    </td>
                    <td className="text-xs muted">{i.owner ?? '-'}</td>
                    <td className="mono text-xs">{fmt(i.started_at)}</td>
                    <td className="mono text-xs">
                      {fmtDuration(i.duration_seconds)}{i.status === 'open' ? ' (ongoing)' : ''}
                    </td>
                    <td>
                      <div className="flex flex-col gap-1 items-start">
                        <span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span>
                        {i.acknowledged_at && (
                          <span className="text-xs muted" title={fmt(i.acknowledged_at)}>
                            Ack by {i.acknowledged_by}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="flex justify-end gap-2">
                        {i.status === 'open' && !i.acknowledged_at && (
                          <button className="btn-sm btn-sm-warn" onClick={() => onAck(i)}>Acknowledge</button>
                        )}
                        <button className="btn-sm" onClick={() => setNotesFor(i)}>
                          Notes{i.notes_count > 0 ? ` (${i.notes_count})` : ''}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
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

      {notesFor && (
        <NotesModal incident={notesFor} onClose={() => setNotesFor(null)} onChanged={load} />
      )}
    </>
  )
}
