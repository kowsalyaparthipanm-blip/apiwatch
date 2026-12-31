import { useEffect, useState } from 'react'
import { listDomains, addDomain, removeDomain, prettyError } from '../lib/api'

export default function DomainsCard() {
  const [list, setList] = useState([])
  const [domain, setDomain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => listDomains().then(setList).catch((e) => setError(prettyError(e)))
  useEffect(() => { load() }, [])

  async function run(job) {
    setError('')
    setBusy(true)
    try { await job(); await load() } catch (e) { setError(prettyError(e)) } finally { setBusy(false) }
  }

  return (
    <article className="card card-amber flex flex-col gap-3" style={{ padding: 24 }}>
      <h2 className="font-semibold">Domain expiry</h2>
      <p className="text-xs muted">Checked daily. Warnings at 30, 14, 7, 3 and 1 days.</p>
      <div className="flex flex-wrap gap-2">
        <input className="field" style={{ maxWidth: 260 }} placeholder="example.com" aria-label="Domain"
          value={domain} onChange={(e) => setDomain(e.target.value)} />
        <button type="button" className="btn-primary" disabled={!domain.trim() || busy}
          onClick={() => run(async () => { await addDomain(domain); setDomain('') })}>Watch domain</button>
      </div>
      {list.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center gap-3 text-sm">
          <b className="mono">{d.domain}</b>
          <span className="muted">{d.expires_at ? `expires ${new Date(d.expires_at).toLocaleDateString()}` : 'expiry unknown'}</span>
          {d.error && <span style={{ color: 'var(--warn-fg)' }}>{d.error}</span>}
          <button type="button" className="btn-sm btn-sm-danger" onClick={() => run(() => removeDomain(d.id))}>Remove</button>
        </div>
      ))}
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
    </article>
  )
}
