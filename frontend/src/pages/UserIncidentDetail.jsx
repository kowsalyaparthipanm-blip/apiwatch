import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { addIncidentUpdate, deleteIncidentUpdate, getIncidentDetail, prettyError } from '../lib/api'
import { fmtDuration } from '../lib/format'
import AiSummary from '../components/AiSummary'

const KIND = {
  opened: { icon: 'report', color: 'var(--err-fg)', label: 'Incident opened' },
  acknowledged: { icon: 'visibility', color: 'var(--info-fg)', label: 'Acknowledged' },
  update: { icon: 'chat', color: 'var(--text)', label: 'Update' },
  resolved: { icon: 'check_circle', color: 'var(--ok-fg)', label: 'Resolved' },
}

function FailDot({ cx, cy, payload }) {
  if (payload.ok || cx == null) return null
  return <circle cx={cx} cy={cy} r={3} fill="#dc2626" />
}

export default function UserIncidentDetail() {
  const { id } = useParams()
  const [inc, setInc] = useState(null)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState('')
  const [isPublic, setIsPublic] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(null)

  const load = () =>
    getIncidentDetail(id)
      .then((d) => { setInc(d); setError(null) })
      .catch((e) => setError(prettyError(e)))

  useEffect(() => {
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [id])

  async function post(e) {
    e.preventDefault()
    setFormError(null)
    setBusy(true)
    try {
      await addIncidentUpdate(id, message, isPublic)
      setMessage('')
      await load()
    } catch (err) {
      setFormError(prettyError(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(updateId) {
    if (!window.confirm('Delete this update?')) return
    try {
      await deleteIncidentUpdate(id, updateId)
      await load()
    } catch (err) {
      setFormError(prettyError(err))
    }
  }

  if (error) {
    return (
      <div className="flex flex-col gap-3">
        <p style={{ color: 'var(--err-fg)' }}>{error}</p>
        <Link to="/incidents" className="text-sm" style={{ color: 'var(--info-fg)' }}>Back to incidents</Link>
      </div>
    )
  }
  if (!inc) return <p className="muted">Loading...</p>

  const open = inc.status === 'open'
  const startMs = new Date(inc.started_at).getTime()
  const endMs = inc.resolved_at ? new Date(inc.resolved_at).getTime() : Date.now()
  const points = inc.checks.map((c) => ({ t: new Date(c.time).getTime(), ms: c.ok ? c.ms : null, ok: c.ok, code: c.code }))

  return (
    <div className="flex flex-col gap-6 max-w-4xl">
      <section className="flex flex-col gap-2">
        <Link to="/incidents" className="text-sm" style={{ color: 'var(--info-fg)' }}>Back to incidents</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight">{inc.api_name}</h1>
          <span className={`pill ${open ? 'pill-err' : 'pill-ok'}`}>{open ? 'Open' : 'Resolved'}</span>
          {inc.acknowledged && <span className="pill pill-info">Acknowledged</span>}
        </div>
        <p className="text-sm">{inc.reason}</p>
        <p className="text-xs muted">
          Started {new Date(inc.started_at).toLocaleString()}
          {inc.resolved_at ? `, resolved ${new Date(inc.resolved_at).toLocaleString()}` : ''}
          {' '}({fmtDuration(inc.duration_seconds)}{open ? ' so far' : ''})
          {' '}<Link to={`/apis/${inc.api_id}`} className="underline">Open the API</Link>
        </p>
      </section>

      <AiSummary key={id} incidentId={id} />

      <article className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
        <h2 className="font-semibold">Response time around the incident</h2>
        {points.length === 0 ? (
          <p className="text-sm muted">No checks were recorded around this incident.</p>
        ) : (
          <div className="inset" style={{ height: 260 }}>
            <ResponsiveContainer>
              <LineChart data={points}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} scale="time"
                  tickFormatter={(t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} />
                <YAxis unit=" ms" width={70} />
                <Tooltip labelFormatter={(t) => new Date(t).toLocaleString()}
                  formatter={(v) => [v == null ? 'Failed' : `${v} ms`, 'Response']} />
                <ReferenceArea x1={startMs} x2={endMs} fill="#dc2626" fillOpacity={0.08} />
                <Line type="monotone" dataKey="ms" stroke="#4f46e5" dot={<FailDot />} connectNulls={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="text-xs muted">
          The shaded area is the incident.{inc.sampled ? ' Long incidents are thinned out to keep this chart fast.' : ''}
        </p>
      </article>

      <article className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
        <h2 className="font-semibold">Timeline</h2>
        <ol className="flex flex-col gap-3">
          {inc.timeline.map((e, i) => {
            const k = KIND[e.kind] || KIND.update
            return (
              <li key={`${e.kind}-${e.id ?? i}`} className="flex gap-3">
                <span className="material-symbols-outlined shrink-0" style={{ fontSize: 20, color: k.color }}>{k.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="font-medium">{k.label}</span>
                    {e.kind === 'update' && e.public && <span className="pill pill-info ml-2">Public</span>}
                  </p>
                  <p className="text-sm wrap-break-word">{e.text}</p>
                  <p className="text-xs muted">{new Date(e.at).toLocaleString()}</p>
                </div>
                {e.kind === 'update' && e.mine && (
                  <button className="btn-sm btn-sm-danger self-start" onClick={() => remove(e.id)}>Delete</button>
                )}
              </li>
            )
          })}
        </ol>

        <form onSubmit={post} className="flex flex-col gap-3 pt-3" style={{ borderTop: '1px solid var(--outline-variant)' }}>
          <label className="flex flex-col gap-1">
            <span className="label">Post an update</span>
            <textarea className="field" rows={3} maxLength={500} required value={message} disabled={busy}
              placeholder="e.g. We found the cause and are rolling back."
              onChange={(e) => setMessage(e.target.value)} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={isPublic} disabled={busy} onChange={(e) => setIsPublic(e.target.checked)} />
            <span className="text-sm">Show this update on my public status page</span>
          </label>
          <p className="text-xs muted">
            Public updates are visible to everyone who has your status page link. Private updates stay here.
          </p>
          {formError && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{formError}</p>}
          <div><button className="btn-primary" disabled={busy || !message.trim()}>{busy ? 'Posting...' : 'Post update'}</button></div>
        </form>
      </article>
    </div>
  )
}
