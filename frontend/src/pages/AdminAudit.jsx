import { useEffect, useState } from 'react'
import { getAudit } from '../lib/api'

export default function AdminAudit() {
  const [rows, setRows] = useState([])
  const [q, setQ] = useState('')
  const [error, setError] = useState(null)

  useEffect(() => {
    const load = () => getAudit().then(setRows).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])

  const shown = rows.filter((r) =>
    `${r.actor} ${r.action} ${r.target || ''}`.toLowerCase().includes(q.toLowerCase()))

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Audit Log</h1>
          <p className="text-[13px] muted">Security and administrative event trail across all accounts.</p>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} className="field sm:w-64" placeholder="Filter by actor, action or target" />
      </div>
      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <article className="card card-amber overflow-hidden" style={{ padding: 0 }}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th><th>Result</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="mono text-xs muted whitespace-nowrap">{r.time ? new Date(r.time).toLocaleString() : '-'}</td>
                  <td className="text-xs">{r.actor}</td>
                  <td><span className="pill pill-info mono">{r.action}</span></td>
                  <td className="text-xs">{r.target ?? '-'}</td>
                  <td><span className={`pill ${r.result === 'Success' ? 'pill-ok' : 'pill-err'}`}>{r.result}</span></td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={5} className="text-sm muted">No audit events yet. Actions like suspending a user or editing an API will appear here.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </article>
    </>
  )
}
