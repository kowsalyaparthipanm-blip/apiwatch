import { useEffect, useState } from 'react'
import {
  getAnnouncements, createAnnouncement, setAnnouncementActive, deleteAnnouncement,
} from '../lib/api'
import { timeAgo } from '../lib/format'

const LEVELS = [
  { key: 'info', label: 'Info', pill: 'pill-info' },
  { key: 'warning', label: 'Warning', pill: 'pill-warn' },
  { key: 'critical', label: 'Critical', pill: 'pill-err' },
]
const EXPIRY = [
  { value: '', label: 'Until I remove it' },
  { value: 1, label: '1 hour' },
  { value: 24, label: '1 day' },
  { value: 168, label: '7 days' },
]

const isExpired = (a) => a.expires_at && new Date(a.expires_at) < new Date()

export default function AdminAnnouncements() {
  const [list, setList] = useState(null)
  const [message, setMessage] = useState('')
  const [level, setLevel] = useState('info')
  const [expires, setExpires] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  async function load() {
    try { const d = await getAnnouncements(); setList(Array.isArray(d) ? d : []); setError(null) }
    catch (e) { setError(e.message) }
  }
  useEffect(() => { load() }, [])

  async function publish(e) {
    e.preventDefault()
    if (!message.trim()) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await createAnnouncement({
        message: message.trim(), level,
        expires_in_hours: expires === '' ? null : Number(expires),
      })
      setMessage('')
      setNotice('Announcement is live for all users.')
      await load()
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  async function toggle(a) {
    setError(null)
    try { await setAnnouncementActive(a.id, !a.is_active); load() }
    catch (e) { setError(e.message) }
  }

  async function remove(a) {
    if (!window.confirm('Delete this announcement?')) return
    setError(null)
    try { await deleteAnnouncement(a.id); load() }
    catch (e) { setError(e.message) }
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Announcements</h1>
        <p className="text-[13px] muted">
          A message shown as a banner to every signed-in user. Each person can dismiss it.
        </p>
      </div>

      <section className="card card-pink">
        <form onSubmit={publish} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            <span className="label">Message</span>
            <textarea required rows={2} maxLength={500} value={message}
              onChange={(e) => setMessage(e.target.value)} className="field"
              placeholder="e.g. Scheduled maintenance tonight 10 PM to 11 PM. Checks may pause." />
            <span className="text-xs muted text-right mono">{message.length}/500</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex flex-col gap-1">
              <span className="label">Type</span>
              <select value={level} onChange={(e) => setLevel(e.target.value)} className="field">
                {LEVELS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">Show for</span>
              <select value={expires} onChange={(e) => setExpires(e.target.value)} className="field">
                {EXPIRY.map((x) => <option key={x.label} value={x.value}>{x.label}</option>)}
              </select>
            </label>
          </div>
          {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
          {notice && <p className="text-sm" style={{ color: 'var(--ok-fg)' }}>{notice}</p>}
          <div>
            <button disabled={busy || !message.trim()} className="btn-primary">
              {busy ? 'Publishing...' : 'Publish announcement'}
            </button>
          </div>
        </form>
      </section>

      <section className="card card-indigo flex flex-col gap-1">
        <h2 className="text-lg font-semibold">All announcements</h2>
        {list === null ? (
          <p className="text-sm muted">Loading...</p>
        ) : list.length === 0 ? (
          <p className="text-sm muted">No announcements yet. Write one above.</p>
        ) : (
          <ul>
            {list.map((a) => {
              const lvl = LEVELS.find((l) => l.key === a.level) || LEVELS[0]
              const live = a.is_active && !isExpired(a)
              return (
                <li key={a.id} className="flex flex-col sm:flex-row sm:items-center gap-3 py-3"
                  style={{ borderTop: '1px solid var(--outline-variant)' }}>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm wrap-break-word">{a.message}</p>
                    <p className="text-xs muted mt-1">
                      {a.created_by}, {timeAgo(a.created_at)}
                      {a.expires_at && (isExpired(a) ? ', expired' : `, ends ${new Date(a.expires_at).toLocaleString()}`)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`pill ${lvl.pill}`}>{lvl.label}</span>
                    <span className={`pill ${live ? 'pill-ok' : 'pill-paused'}`}>
                      {live ? 'Live' : isExpired(a) ? 'Expired' : 'Hidden'}
                    </span>
                    {!isExpired(a) && (
                      <button className="btn-sm" onClick={() => toggle(a)}>{a.is_active ? 'Hide' : 'Show'}</button>
                    )}
                    <button className="btn-sm btn-sm-danger" onClick={() => remove(a)}>Delete</button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}
