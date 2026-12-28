import { useEffect, useState } from 'react'
import { getHeartbeatToken, rotateHeartbeat, updateHeartbeat, prettyError } from '../lib/api'
import { everyLabel } from '../lib/target'
import HeartbeatSnippets from './HeartbeatSnippets'

const EVERY = [[60, "1 minute"], [300, "5 minutes"], [900, "15 minutes"], [1800, "30 minutes"], [3600, "1 hour"], [21600, "6 hours"], [43200, "12 hours"], [86400, "1 day"], [604800, "1 week"]]
const GRACE = [[0, "None"], [60, "1 minute"], [300, "5 minutes"], [900, "15 minutes"], [1800, "30 minutes"], [3600, "1 hour"], [10800, "3 hours"]]

const when = (iso) => (iso ? new Date(iso).toLocaleString() : null)

export default function HeartbeatPanel({ api, onChanged }) {
  const [path, setPath] = useState(null)
  const [noAccess, setNoAccess] = useState(false)
  const [msg, setMsg] = useState(null)
  const [every, setEvery] = useState(api.interval_seconds)
  const [grace, setGrace] = useState(api.grace_seconds ?? 300)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getHeartbeatToken(api.id).then((r) => setPath(r.path)).catch(() => setNoAccess(true))
  }, [api.id])

  const lastPing = when(api.hb_last_ping_at)
  const due = api.hb_last_ping_at
    ? new Date(new Date(api.hb_last_ping_at).getTime() + (api.interval_seconds + (api.grace_seconds ?? 0)) * 1000)
    : null

  async function act(fn, okText) {
    setMsg(null); setBusy(true)
    try { const r = await fn(); if (okText) setMsg({ kind: 'ok', text: okText }); return r }
    catch (e) { setMsg({ kind: 'err', text: prettyError(e) }) }
    finally { setBusy(false) }
  }

  async function rotate() {
    if (!window.confirm('Create a new URL? The old URL stops working immediately, so update your job.')) return
    const r = await act(() => rotateHeartbeat(api.id), 'New URL created. Update your job.')
    if (r) setPath(r.path)
  }
  async function save(e) {
    e.preventDefault()
    const r = await act(() => updateHeartbeat(api.id, { interval_seconds: Number(every), grace_seconds: Number(grace) }), 'Saved.')
    if (r) onChanged && onChanged(r)
  }
  async function togglePause() {
    const r = await act(() => updateHeartbeat(api.id, { is_active: !api.is_active }), api.is_active ? 'Paused. No alerts while paused.' : 'Resumed.')
    if (r) onChanged && onChanged(r)
  }

  return (
    <article className="card card-teal flex flex-col gap-4" style={{ padding: 24 }} aria-label="Heartbeat">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Heartbeat</h2>
          <p className="text-xs muted mt-1">Your job pings the URL below. No ping within the expected time plus grace opens an incident.</p>
        </div>
        {!noAccess && <button className="btn-sm btn-sm-warn" disabled={busy} onClick={togglePause}>{api.is_active ? 'Pause' : 'Resume'}</button>}
      </header>

      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
        <div className="inset" style={{ padding: 12 }}><dt className="label">Last ping</dt>
          <dd>{lastPing ? <>{lastPing} <span className={`pill ${api.hb_last_status === 'fail' ? 'pill-err' : 'pill-ok'} ml-1`}>{api.hb_last_status === 'fail' ? 'Job failed' : 'OK'}</span></> : 'No ping yet'}</dd></div>
        <div className="inset" style={{ padding: 12 }}><dt className="label">Expected</dt><dd>Every {everyLabel(api.interval_seconds)}, {api.grace_seconds ? `${everyLabel(api.grace_seconds)} grace` : 'no grace'}</dd></div>
        <div className="inset" style={{ padding: 12 }}><dt className="label">Next ping due by</dt><dd>{due ? due.toLocaleString() : 'Waiting for the first ping'}</dd></div>
      </dl>

      {noAccess
        ? <p className="text-sm muted">Only the owner of this monitor can see its ping URL.</p>
        : path ? <HeartbeatSnippets path={path} /> : <p className="text-sm muted">Loading...</p>}

      {!noAccess && (
        <form onSubmit={save} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1"><span className="label">Job runs every</span>
            <select className="field" value={every} onChange={(e) => setEvery(e.target.value)}>
              {[...EVERY, ...(EVERY.some(([v]) => v === api.interval_seconds) ? [] : [[api.interval_seconds, everyLabel(api.interval_seconds)]])].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="label">Grace time</span>
            <select className="field" value={grace} onChange={(e) => setGrace(e.target.value)}>
              {[...GRACE, ...(GRACE.some(([v]) => v === (api.grace_seconds ?? 300)) ? [] : [[api.grace_seconds, everyLabel(api.grace_seconds)]])].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
          <button className="btn-primary" disabled={busy}>Save timing</button>
          <button type="button" className="btn-sm btn-sm-danger" disabled={busy} onClick={rotate}>Create a new URL</button>
        </form>
      )}
      {msg && <p className="text-sm" style={{ color: msg.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</p>}
    </article>
  )
}
