import { useEffect, useState } from 'react'
import SharedDetail from './SharedDetail'
import { getTeam, inviteMember, acceptInvite, removeMember, getSharedMonitors, setMemberRole, editShared, prettyError } from '../lib/api'

const inviteToken = () => new URLSearchParams(window.location.hash.slice(1)).get('invite')

export default function TeamCard() {
  const [team, setTeam] = useState(null)
  const [email, setEmail] = useState('')
  const [link, setLink] = useState('')
  const [token, setToken] = useState(inviteToken)
  const [shared, setShared] = useState(null)
  const [open, setOpen] = useState(null)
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
          <span>{m.email}</span><span className="muted">{m.accepted ? '' : 'invited'}</span>
          <select className="field" style={{ width: 110 }} aria-label={`Role for ${m.email}`} value={m.role}
            onChange={(e) => run(() => setMemberRole(m.id, e.target.value))}>
            <option value="viewer">viewer</option><option value="editor">editor</option>
          </select>
          <button type="button" className="btn-sm btn-sm-danger" onClick={() => run(() => removeMember(m.id))}>Remove</button>
        </div>
      ))}
      {team?.shared_with_me.length > 0 && <span className="label">Shared with me</span>}
      {team?.shared_with_me.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-3 text-sm">
          <span>{s.owner}</span>
          <button type="button" className="btn-sm"
            onClick={() => run(async () => { setOpen(null); setShared({ id: s.owner_id, owner: s.owner, editor: s.role === 'editor', rows: await getSharedMonitors(s.owner_id) }) })}>View</button>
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
                <tr key={i}><td><button type="button" className="btn-sm" onClick={() => setOpen(r)}>{r.name}</button></td><td>{r.type}</td>
                  <td><span className={`pill ${!r.active ? 'pill-paused' : r.open_incident ? 'pill-err' : 'pill-ok'}`}>
                    {!r.active ? 'Paused' : r.open_incident ? 'Incident' : 'OK'}</span></td>
                  <td className="mono">{r.uptime_24h == null ? '-' : `${r.uptime_24h}%`}</td>
                  {shared.editor && (
                    <td className="flex gap-1">
                      {[['active', r.active ? 'Pause' : 'Resume'], ['name', 'Rename']].map(([field, label]) => (
                        <button key={field} type="button" className="btn-sm" onClick={() => {
                          const name = field === 'name' ? window.prompt('New name', r.name) : null
                          if (field === 'name' && !name?.trim()) return
                          run(async () => {
                            const u = await editShared(shared.id, r.id, field === 'name' ? { name } : { is_active: !r.active })
                            setShared((x) => ({ ...x, rows: x.rows.map((m) => (m.id === u.id ? { ...m, name: u.name, active: u.active } : m)) }))
                          })
                        }}>{label}</button>
                      ))}
                    </td>
                  )}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shared && open && <SharedDetail ownerId={shared.id} apiId={open.id} name={open.name} />}
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
    </article>
  )
}
