import { useEffect, useState } from 'react'
import { getAudit } from '../lib/api'

const ACTIONS = [
  'LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGIN_BLOCKED', 'LOGIN_LOCKED', 'USER_SIGNUP',
  'USER_SUSPENDED', 'USER_REACTIVATED', 'USER_ROLE_CHANGED', 'USER_QUOTA_UPDATED', 'USER_DELETED',
  'ACCOUNT_UNLOCKED',
  'API_ENDPOINT_CREATED', 'API_UPDATED', 'API_MONITOR_PAUSED', 'API_MONITOR_RESUMED', 'API_DELETED',
  'INCIDENT_ACKNOWLEDGED', 'INCIDENT_NOTE_ADDED',
  'SETTINGS_UPDATED', 'PLATFORM_ALERT_SENT', 'PLATFORM_ALERT_RECOVERED',
  'QUOTA_REQUESTED', 'QUOTA_REQUEST_APPROVED', 'QUOTA_REQUEST_REJECTED',
  'ANNOUNCEMENT_CREATED', 'ANNOUNCEMENT_SHOWN', 'ANNOUNCEMENT_HIDDEN', 'ANNOUNCEMENT_DELETED',
  'RETENTION_CLEANUP', 'USER_FORCED_LOGOUT', 'INCIDENT_ESCALATED', 'DIGEST_SENT',
]

const RANGES = [
  { label: 'Last 24 hours', hours: 24 },
  { label: 'Last 7 days', hours: 168 },
  { label: 'Last 30 days', hours: 720 },
  { label: 'All time', hours: '' },
]

const PAGE = 50

function toCsv(rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['timestamp', 'actor', 'action', 'target', 'result']
  const body = rows.map((r) => [r.time, r.actor, r.action, r.target, r.result].map(esc).join(','))
  return [head.join(','), ...body].join('\n')
}

function downloadCsv(rows) {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `apiwatch-audit-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function AdminAudit() {
  const [rows, setRows] = useState([])
  const [q, setQ] = useState('')
  const [action, setAction] = useState('')
  const [result, setResult] = useState('')
  const [hours, setHours] = useState(168)
  const [shown, setShown] = useState(PAGE)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      getAudit({ q, action, result, hours, limit: 1000 })
        .then((d) => alive && (setRows(d), setError(null)))
        .catch((e) => alive && setError(e.message))
    const delay = setTimeout(load, q ? 300 : 0) // small debounce while typing
    const t = setInterval(load, 15000)
    return () => { alive = false; clearTimeout(delay); clearInterval(t) }
  }, [q, action, result, hours])

  useEffect(() => setShown(PAGE), [q, action, result, hours])

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Audit Log</h1>
          <p className="text-[13px] muted">Security and administrative event trail, including sign-in attempts.</p>
        </div>
        <button className="btn-ghost" onClick={() => downloadCsv(rows)} disabled={rows.length === 0}>
          <span className="material-symbols-outlined" style={{ fontSize: 18 }}>download</span>
          Export CSV ({rows.length})
        </button>
      </div>

      <section className="card card-amber grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" style={{ padding: 12 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} className="field" placeholder="Search actor or target" />
        <select value={action} onChange={(e) => setAction(e.target.value)} className="field">
          <option value="">All actions</option>
          {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={result} onChange={(e) => setResult(e.target.value)} className="field">
          <option value="">Any result</option>
          <option value="Success">Success</option>
          <option value="Failed">Failed</option>
        </select>
        <select value={hours} onChange={(e) => setHours(e.target.value)} className="field">
          {RANGES.map((r) => <option key={r.label} value={r.hours}>{r.label}</option>)}
        </select>
      </section>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <article className="card card-amber overflow-hidden" style={{ padding: 0 }}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th><th>Result</th></tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((r) => (
                <tr key={r.id}>
                  <td className="mono text-xs muted whitespace-nowrap">{r.time ? new Date(r.time).toLocaleString() : '-'}</td>
                  <td className="text-xs">{r.actor}</td>
                  <td><span className={`pill mono ${r.result === 'Success' ? 'pill-info' : 'pill-err'}`}>{r.action}</span></td>
                  <td className="text-xs">{r.target ?? '-'}</td>
                  <td><span className={`pill ${r.result === 'Success' ? 'pill-ok' : 'pill-err'}`}>{r.result}</span></td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={5} className="text-sm muted">No audit events match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > shown && (
          <div className="p-3 text-center" style={{ borderTop: '1px solid var(--outline-variant)' }}>
            <button className="btn-sm" onClick={() => setShown(shown + PAGE)}>
              Show more ({rows.length - shown} remaining)
            </button>
          </div>
        )}
      </article>
    </>
  )
}
