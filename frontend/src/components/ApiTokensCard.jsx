import { useEffect, useState } from 'react'
import { API_BASE, listApiTokens, createApiToken, revokeApiToken, prettyError } from '../lib/api'

const SCOPES = ['status:read', 'maintenance:write', 'monitors:write']
const day = (d) => (d ? new Date(d).toLocaleDateString() : 'never')

export default function ApiTokensCard() {
  const [tokens, setTokens] = useState([])
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState(['status:read'])
  const [days, setDays] = useState('90')
  const [fresh, setFresh] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [error, setError] = useState('')

  const load = () => listApiTokens().then(setTokens).catch((e) => setError(prettyError(e)))
  useEffect(() => { load() }, [])

  async function run(job) {
    setError('')
    try { await job(); await load() } catch (e) { setError(prettyError(e)) }
  }
  const create = () => run(async () => {
    const t = await createApiToken({ name: name.trim(), scopes, expires_days: days ? Number(days) : null })
    setFresh(t.token)
    setName('')
  })
  const toggle = (s) => setScopes(scopes.includes(s) ? scopes.filter((x) => x !== s) : [...scopes, s])
  const base = API_BASE.startsWith('http') ? API_BASE : window.location.origin + API_BASE

  return (
    <article className="card card-teal flex flex-col gap-4" style={{ padding: 24 }}>
      <header>
        <h2 className="font-semibold">API tokens</h2>
        <p className="text-xs muted">For scripts and CI/CD. A token is shown only once.</p>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <input className="field" style={{ maxWidth: 220 }} maxLength={50} placeholder="Token name"
          aria-label="Token name" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="field" style={{ width: 150 }} aria-label="Expiry" value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="30">30 days</option><option value="90">90 days</option>
          <option value="365">1 year</option><option value="">No expiry</option>
        </select>
        {SCOPES.map((s) => (
          <label key={s} className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={scopes.includes(s)} onChange={() => toggle(s)} />{s}
          </label>
        ))}
        <button type="button" className="btn-primary" disabled={!name.trim() || !scopes.length} onClick={create}>Create</button>
      </div>
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {fresh && (
        <div className="inset flex flex-col gap-2" style={{ padding: 12 }}>
          <p className="text-sm">Copy this now. You will not see it again.</p>
          <code className="mono" style={{ wordBreak: 'break-all' }}>{fresh}</code>
          <button type="button" className="btn-sm self-start" onClick={() => setFresh('')}>Done</button>
        </div>
      )}
      {tokens.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center gap-3 text-sm">
          <b>{t.name}</b><span className="mono">{t.prefix}…</span><span className="muted">{t.scopes.join(', ')}</span>
          <span className="muted">used: {day(t.last_used_at)}, expires: {day(t.expires_at)}</span>
          <button type="button" className="btn-sm btn-sm-danger"
            onClick={() => (confirm === t.id ? run(() => revokeApiToken(t.id)) : setConfirm(t.id))}>
            {confirm === t.id ? 'Confirm revoke' : 'Revoke'}
          </button>
        </div>
      ))}
      <pre className="inset mono text-xs" style={{ padding: 12, overflowX: 'auto' }}>{`# start a 15 minute maintenance window (maintenance:write)
curl -X POST ${base}/v1/maintenance -H "Authorization: Bearer $AWK_TOKEN" -H "Content-Type: application/json" -d '{"minutes":15}'
# end it, using the id from the answer
curl -X POST ${base}/v1/maintenance/ID/end -H "Authorization: Bearer $AWK_TOKEN"
# status (status:read)
curl ${base}/v1/monitors -H "Authorization: Bearer $AWK_TOKEN"`}</pre>
    </article>
  )
}
