import { useEffect, useState } from 'react'
import { getAccount, exportMyData, requestDeletion, cancelDeletion, prettyError } from '../lib/api'

const when = (d) => new Date(d).toLocaleString()

export default function AccountCard() {
  const [info, setInfo] = useState(null)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')

  const load = () => getAccount().then(setInfo).catch((e) => setError(prettyError(e)))
  useEffect(() => { load() }, [])

  async function run(job) {
    setError('')
    try { await job(); await load() } catch (e) { setError(prettyError(e)) }
  }
  const download = () => run(async () => {
    const res = await exportMyData()
    if (!res.ok) throw new Error(res.status === 429 ? 'Export limit reached. Try again later.' : 'Export failed.')
    const url = URL.createObjectURL(await res.blob())
    const link = Object.assign(document.createElement('a'), { href: url, download: 'apiwatch-data.json' })
    link.click()
    URL.revokeObjectURL(url)
  })

  if (!info) return error ? <p className="text-sm">{error}</p> : null
  return (
    <article className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
      <h2 className="font-semibold">Login history and your data</h2>
      <div style={{ overflow: 'auto', maxHeight: 260 }}>
        <table className="tbl">
          <thead><tr><th>Time</th><th>IP</th><th>Device</th><th>Event</th><th>Result</th></tr></thead>
          <tbody>
            {info.logins.map((l, i) => (
              <tr key={i}><td>{when(l.time)}</td><td className="mono">{l.ip || '-'}</td><td>{l.device || '-'}</td><td>{l.event}</td><td>{l.result}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn-ghost self-start" onClick={download}>Download my data (JSON)</button>
      {info.deletion_at ? (
        <div className="banner banner-warn flex flex-wrap items-center gap-3">
          <span>Your account will be deleted after {when(info.deletion_at)}.</span>
          <button type="button" className="btn-sm" onClick={() => run(cancelDeletion)}>Keep my account</button>
        </div>
      ) : info.can_delete && (
        <div className="flex flex-col gap-2">
          <span className="label">Delete account (7 days to cancel)</span>
          <div className="flex flex-wrap gap-2">
            <input className="field" style={{ maxWidth: 220 }} type="password" autoComplete="current-password"
              placeholder="Password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {info.needs_code && (
              <input className="field" style={{ maxWidth: 160 }} placeholder="2FA code" aria-label="2FA code"
                value={code} onChange={(e) => setCode(e.target.value)} />
            )}
            <button type="button" className="btn-sm-danger" disabled={!password}
              onClick={() => run(async () => { await requestDeletion({ password, code }); setPassword(''); setCode('') })}>
              Delete my account
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
    </article>
  )
}
