import { useEffect, useState } from 'react'
import { listChannels, addChannel, toggleChannel, removeChannel, testChannel, prettyError } from '../lib/api'

const NAMES = { slack: 'Slack', discord: 'Discord', teams: 'Microsoft Teams', telegram: 'Telegram', webhook: 'Generic webhook' }

export default function ChannelsCard() {
  const [list, setList] = useState([])
  const [kind, setKind] = useState('teams')
  const [f, setF] = useState({ url: '', bot_token: '', chat_id: '' })
  const [secret, setSecret] = useState('')
  const [note, setNote] = useState('')

  const load = () => listChannels().then(setList).catch((e) => setNote(prettyError(e)))
  useEffect(() => { load() }, [])

  async function run(job) {
    setNote('')
    try { await job() } catch (e) { setNote(prettyError(e)) }
    await load()
  }
  const input = (k, label, type = 'text') => (
    <input className="field mono" style={{ flex: '1 1 220px' }} type={type} placeholder={label} aria-label={label}
      autoComplete="off" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  )
  const add = () => run(async () => {
    const c = await addChannel({ kind, ...f })
    setSecret(c.signing_secret || '')
    setF({ url: '', bot_token: '', chat_id: '' })
  })

  return (
    <article className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
      <header>
        <h2 className="font-semibold">More alert channels</h2>
        <p className="text-xs muted">The Slack/Discord switch on each alert rule also controls these channels.</p>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <select className="field" style={{ width: 180 }} aria-label="Channel type" value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.entries(NAMES).filter(([k]) => k !== 'slack' && k !== 'discord').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {kind === 'telegram'
          ? <>{input('bot_token', 'Bot token', 'password')}{input('chat_id', 'Chat id')}</>
          : input('url', 'https:// webhook URL', 'password')}
        <button type="button" className="btn-primary" onClick={add}>Add channel</button>
      </div>
      {secret && (
        <div className="inset flex flex-col gap-2" style={{ padding: 12 }}>
          <p className="text-sm">Signing secret, shown only once. Each request has X-APIWatch-Signature: sha256=HMAC of the body.</p>
          <code className="mono" style={{ wordBreak: 'break-all' }}>{secret}</code>
          <button type="button" className="btn-sm self-start" onClick={() => setSecret('')}>Done</button>
        </div>
      )}
      {note && <p className="text-sm" role="status">{note}</p>}
      {list.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-3 text-sm">
          <b>{NAMES[c.kind]}</b>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={c.enabled} onChange={(e) => run(() => toggleChannel(c.id, e.target.checked))} />On
          </label>
          <button type="button" className="btn-sm" onClick={() => run(async () => {
            const r = await testChannel(c.id)
            setNote(r.ok ? 'Test message sent.' : r.error)
          })}>Send test</button>
          <button type="button" className="btn-sm btn-sm-danger" onClick={() => run(() => removeChannel(c.id))}>Remove</button>
          {c.last_error && <span style={{ color: 'var(--err-fg)' }}>Last error: {c.last_error}</span>}
        </div>
      ))}
    </article>
  )
}
