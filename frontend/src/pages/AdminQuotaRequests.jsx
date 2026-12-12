import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Modal from '../components/Modal'
import { getQuotaRequests, approveQuotaRequest, rejectQuotaRequest } from '../lib/api'
import { timeAgo } from '../lib/format'

const FILTERS = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
]

const STATUS = {
  pending: 'pill-warn',
  approved: 'pill-ok',
  rejected: 'pill-err',
}

// Approve / reject dialog with an optional note the user will see
function DecisionModal({ req, mode, onClose, onDone }) {
  const approve = mode === 'approve'
  const [note, setNote] = useState('')
  const [extra, setExtra] = useState(req.extra_apis)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (approve) {
        const n = Number(extra)
        if (!Number.isInteger(n) || n < 1 || n > 50) throw new Error('Extra APIs must be between 1 and 50')
        await approveQuotaRequest(req.id, note.trim(), n)
      } else {
        await rejectQuotaRequest(req.id, note.trim())
      }
      onDone()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <Modal title={approve ? 'Approve request' : 'Reject request'} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm">
          <b>{req.email}</b> asked for <b className="mono">+{req.extra_apis}</b> APIs.
          Current limit is <b className="mono">{req.current_quota}</b> ({req.used} in use).
        </p>
        {req.reason && (
          <p className="inset text-sm">{req.reason}</p>
        )}
        {approve && (
          <label className="flex flex-col gap-1">
            <span className="label">Extra APIs to grant</span>
            <input type="number" min={1} max={50} value={extra} onChange={(e) => setExtra(e.target.value)}
              className="field" style={{ maxWidth: 140 }} />
            <span className="text-xs muted">
              New limit: <b className="mono">{Math.min(100, (req.current_quota || 0) + (Number(extra) || 0))}</b>
            </span>
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="label">Note for the user (optional)</span>
          <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="field" />
        </label>
        {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">Cancel</button>
          <button disabled={busy} className="btn-primary">
            {busy ? 'Saving...' : approve ? 'Approve' : 'Reject'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default function AdminQuotaRequests() {
  const [filter, setFilter] = useState('pending')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [dialog, setDialog] = useState(null)   // { req, mode }

  async function load(f = filter) {
    try {
      const d = await getQuotaRequests(f)
      setRows(Array.isArray(d) ? d : [])
      setError(null)
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    load(filter)
    const t = setInterval(() => load(filter), 15000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter])

  function done() {
    setNotice(dialog.mode === 'approve' ? `Approved ${dialog.req.email}.` : `Rejected ${dialog.req.email}.`)
    setDialog(null)
    load()
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Quota requests</h1>
        <p className="text-[13px] muted">Users asking for a higher API limit.</p>
      </div>

      <div className="flex gap-2 flex-wrap">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => { setFilter(f.key); setNotice(null) }}
            className={`chip ${filter === f.key ? 'active' : ''}`}>{f.label}</button>
        ))}
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {notice && <p style={{ color: 'var(--ok-fg)' }}>{notice}</p>}

      <section className="card card-indigo overflow-x-auto" style={{ padding: 0 }}>
        {rows === null ? (
          <p className="p-4 muted">Loading...</p>
        ) : rows.length === 0 ? (
          <p className="p-4 muted">
            {filter === 'pending' ? 'No pending requests.' : 'No requests here.'}
          </p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>User</th><th>Asked for</th><th>Limit now</th><th>Reason</th>
                <th>Status</th><th>When</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/admin/users/${r.user_id}`} className="underline">{r.email}</Link></td>
                  <td className="mono">+{r.extra_apis}</td>
                  <td className="mono">{r.used} / {r.current_quota}</td>
                  <td style={{ maxWidth: 260 }}>
                    <span className="block truncate" title={r.reason || ''}>{r.reason || '-'}</span>
                  </td>
                  <td>
                    <span className={`pill ${STATUS[r.status]}`}>{r.status}</span>
                    {r.status !== 'pending' && r.resolved_by && (
                      <span className="block text-xs muted mt-1">by {r.resolved_by}</span>
                    )}
                  </td>
                  <td className="text-xs muted whitespace-nowrap">{timeAgo(r.created_at)}</td>
                  <td className="whitespace-nowrap">
                    {r.status === 'pending' && (
                      <span className="flex gap-2">
                        <button className="btn-sm btn-sm-primary" onClick={() => setDialog({ req: r, mode: 'approve' })}>Approve</button>
                        <button className="btn-sm btn-sm-danger" onClick={() => setDialog({ req: r, mode: 'reject' })}>Reject</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {dialog && <DecisionModal req={dialog.req} mode={dialog.mode} onClose={() => setDialog(null)} onDone={done} />}
    </>
  )
}
