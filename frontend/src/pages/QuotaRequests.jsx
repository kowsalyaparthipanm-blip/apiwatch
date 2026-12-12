import { useEffect, useState } from 'react'
import { getQuota, getMyQuotaRequests, createQuotaRequest } from '../lib/api'
import { timeAgo } from '../lib/format'

const STATUS = {
  pending: { label: 'Waiting for admin', pill: 'pill-warn' },
  approved: { label: 'Approved', pill: 'pill-ok' },
  rejected: { label: 'Rejected', pill: 'pill-err' },
}

export default function QuotaRequests() {
  const [quota, setQuota] = useState(null)
  const [list, setList] = useState([])
  const [extra, setExtra] = useState(5)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  async function load() {
    try {
      const [q, l] = await Promise.all([getQuota(), getMyQuotaRequests()])
      setQuota(q)
      setList(Array.isArray(l) ? l : [])
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 20000)   // so an approval shows up without a refresh
    return () => clearInterval(t)
  }, [])

  const hasPending = list.some((r) => r.status === 'pending')

  async function submit(e) {
    e.preventDefault()
    setError(null)
    setNotice(null)
    const n = Number(extra)
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      setError('Enter a whole number between 1 and 50.')
      return
    }
    setBusy(true)
    try {
      await createQuotaRequest(n, reason.trim())
      setReason('')
      setNotice('Request sent. The admin will review it.')
      await load()
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Request more APIs</h1>
        <p className="text-[13px] muted">
          Need to monitor more than your limit? Ask the admin to raise it.
        </p>
      </div>

      {quota && quota.quota != null && (
        <section className="card card-teal flex items-center justify-between gap-4">
          <span className="text-sm muted">You are using</span>
          <span className="mono text-2xl font-semibold">{quota.used} / {quota.quota}</span>
        </section>
      )}

      <section className="card card-indigo">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            <span className="label">How many more APIs?</span>
            <input type="number" min={1} max={50} value={extra} disabled={hasPending}
              onChange={(e) => setExtra(e.target.value)} className="field" style={{ maxWidth: 140 }} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">What do you need them for? (optional)</span>
            <textarea value={reason} maxLength={500} rows={3} disabled={hasPending}
              onChange={(e) => setReason(e.target.value)} className="field"
              placeholder="e.g. We are adding 4 new microservices to our checkout flow" />
          </label>
          {hasPending && (
            <p className="text-sm muted">You already have a request waiting. You can send another once it is answered.</p>
          )}
          {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
          {notice && <p className="text-sm" style={{ color: 'var(--ok-fg)' }}>{notice}</p>}
          <div>
            <button disabled={busy || hasPending} className="btn-primary">
              {busy ? 'Sending...' : 'Send request'}
            </button>
          </div>
        </form>
      </section>

      <section className="card card-pink flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Your requests</h2>
        {list.length === 0 ? (
          <p className="text-sm muted">You have not sent any requests yet.</p>
        ) : (
          <ul className="flex flex-col">
            {list.map((r) => {
              const s = STATUS[r.status] || STATUS.pending
              return (
                <li key={r.id} className="flex flex-col gap-1 py-3"
                  style={{ borderTop: '1px solid var(--outline-variant)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">+{r.extra_apis} APIs</span>
                    <span className={`pill ${s.pill}`}>{s.label}</span>
                  </div>
                  {r.reason && <p className="text-sm muted">{r.reason}</p>}
                  {r.status === 'approved' && r.granted_quota != null && (
                    <p className="text-sm">Your limit is now <b className="mono">{r.granted_quota}</b>.</p>
                  )}
                  {r.admin_note && <p className="text-sm">Admin note: {r.admin_note}</p>}
                  <p className="text-xs muted">
                    Sent {timeAgo(r.created_at)}
                    {r.resolved_at ? `, answered ${timeAgo(r.resolved_at)}` : ''}
                  </p>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
