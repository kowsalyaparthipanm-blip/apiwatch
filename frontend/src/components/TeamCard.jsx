import { useEffect, useState } from 'react'
import { getTeam, inviteMember, acceptInvite, removeMember, getSharedMonitors, prettyError } from '../lib/api'

const inviteToken = () => new URLSearchParams(window.location.hash.slice(1)).get('invite')

export default function TeamCard() {
  const [team, setTeam] = useState(null)
  const [email, setEmail] = useState('')
  const [link, setLink] = useState('')
  const [token, setToken] = useState(inviteToken)
  const [shared, setShared] = useState(null)
  const [error, setError] = useState('')

  const load = () => getTeam().then(setTeam).catch((e) => setError(prettyError(e)))
  useEffect(() => { load() }, [])

  async function run(job) {
    setError('')
    try { await job(); await load() } catch (e) { setError(prettyError(e)) }
  }
  const accept = () => run(async () => {
    await acceptInvite(token)
    setToken(null)
    window.history.replaceState(null, '', window.location.pathname)
  })

  return (
    <article className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
      <h2 className="font-semibold">Team (read-only sharing)</h2>
      {token && (
        <div className="banner banner-warn flex flex-wrap items-center gap-3">
          <span>You have a team invite.</span>
          <button type="button" className="btn-sm" onClick={accept}>Accept</button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <input type="email" className="field" style={{ maxWidth: 260 }} placeholder="teammate@example.com"
          aria-label="Teammate email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="button" className="btn-primary" disabled={!email.trim()}
          onClick={() => run(async () => { setLink((await inviteMember(email.trim())).link); setEmail('') })}>Invite viewer</button>
      </div>
      {link && <p className="text-xs">Invite link (valid 7 days): <code className="mono" style={{ wordBreak: 'break-all' }}>{link}</code></p>}
      {team?.members.map((m) => (
        <div key={m.id} className="flex flex-wrap items-center gap-3 text-sm">
          <span>{m.email}</span><span className="muted">{m.accepted ? 'viewer' : 'invited'}</span>
          <button type="button" className="btn-sm btn-sm-danger" onClick={() => run(() => removeMember(m.id))}>Remove</button>
        </div>
      ))}
      {team?.shared_with_me.length > 0 && <span className="label">Shared with me</span>}
      {team?.shared_with_me.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-3 text-sm">
          <span>{s.owner}</span>
          <button type="button" className="btn-sm"
            onClick={() => run(async () => setShared({ owner: s.owner, rows: await getSharedMonitors(s.owner_id) }))}>View</button>
          <button type="button" className="btn-sm btn-sm-danger"
            onClick={() => run(async () => { await removeMember(s.id); setShared(null) })}>Leave</button>
        </div>
      ))}
      {shared && (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>{shared.owner}</th><th>Type</th><th>Status</th><th>Uptime 24h</th></tr></thead>
            <tbody>
              {shared.rows.map((r, i) => (
                <tr key={i}><td>{r.name}</td><td>{r.type}</td>
                  <td><span className={`pill ${!r.active ? 'pill-paused' : r.open_incident ? 'pill-err' : 'pill-ok'}`}>
                    {!r.active ? 'Paused' : r.open_incident ? 'Incident' : 'OK'}</span></td>
                  <td className="mono">{r.uptime_24h == null ? '-' : `${r.uptime_24h}%`}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
    </article>
  )
}
