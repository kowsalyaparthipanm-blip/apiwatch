import { useEffect, useState } from 'react'
import { clearSession, getSessions, revokeSession, prettyError } from '../lib/api'

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-')

export default function SessionsCard() {
  const [rows, setRows] = useState(null)
  const [msg, setMsg] = useState(null)       // { kind: 'ok' | 'err', text }
  const [busy, setBusy] = useState(null)     // id being ended

  const load = () =>
    getSessions().then((r) => setRows(Array.isArray(r) ? r : [])).catch((e) => { setRows([]); setMsg({ kind: 'err', text: prettyError(e) }) })
  useEffect(() => { load() }, [])

  async function end(s) {
    const text = s.current ? 'End this session? You will be logged out here.' : `Log out ${s.device}?`
    if (!window.confirm(text)) return
    setMsg(null)
    setBusy(s.id)
    try {
      await revokeSession(s.id)
      if (s.current) { clearSession(); window.location.href = '/login'; return }
      setMsg({ kind: 'ok', text: 'That device was logged out.' })
      await load()
    } catch (e) {
      setMsg({ kind: 'err', text: prettyError(e) })
    } finally {
      setBusy(null)
    }
  }

  if (!rows) return null
  return (
    <section className="card card-teal flex flex-col gap-3" style={{ padding: 24 }} aria-label="Active sessions">
      <header>
        <h2 className="font-semibold">Where you are logged in</h2>
        <p className="text-xs muted mt-1">Each login is one device. End the ones you do not recognise.</p>
      </header>
      {rows.length === 0 ? (
        <p className="text-sm muted">No tracked sessions yet. They appear the next time you log in.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((s) => (
            <li key={s.id} className="inset flex flex-wrap items-center justify-between gap-3" style={{ padding: 12 }}>
              <div className="flex flex-col">
                <span className="text-sm font-medium">
                  {s.device} {s.current && <span className="pill pill-ok ml-2">This device</span>}
                </span>
                <span className="text-xs muted">
                  {s.ip ? `${s.ip} · ` : ''}Signed in {when(s.created_at)} · Last active {when(s.last_seen_at)}
                </span>
              </div>
              <button className="btn-sm btn-sm-danger" disabled={busy === s.id} onClick={() => end(s)}>
                {s.current ? 'Log out here' : 'Log out'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="text-sm" style={{ color: msg.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</p>}
    </section>
  )
}
