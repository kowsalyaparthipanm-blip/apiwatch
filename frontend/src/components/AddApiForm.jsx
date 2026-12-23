import { useState } from 'react'
import { addApi, prettyError } from '../lib/api'
import HeaderRows from './HeaderRows'

const INTERVALS = [
  { value: 30, label: '30s' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
]
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']

export default function AddApiForm({ onAdded, disabled, groups = [] }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [interval, setIntervalSec] = useState(30)
  const [advanced, setAdvanced] = useState(false)
  const [method, setMethod] = useState('GET')
  const [rows, setRows] = useState([])
  const [body, setBody] = useState('')
  const [groupName, setGroupName] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  const canHaveBody = !['GET', 'HEAD'].includes(method)

  async function submit(e) {
    e.preventDefault()
    setErr(null)
    const headers = {}
    for (const r of rows) {
      const n = r.name.trim()
      if (!n && !r.value.trim()) continue
      if (!n) return setErr('Every header needs a name.')
      headers[n] = r.value
    }
    const payload = { name, url, method, interval_seconds: Number(interval), headers }
    if (canHaveBody && body.trim()) payload.request_body = body
    if (groupName.trim()) payload.group_name = groupName.trim()
    setBusy(true)
    try {
      await addApi(payload)
      setName('')
      setUrl('')
      setRows([])
      setBody('')
      setGroupName('')
      onAdded?.()
    } catch (e2) {
      setErr(prettyError(e2))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card card-indigo" style={disabled ? { opacity: 0.6 } : undefined}>
      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <label className="md:col-span-3 flex flex-col gap-1">
          <span className="label">Name</span>
          <input required disabled={disabled} value={name} onChange={(e) => setName(e.target.value)}
            className="field" placeholder="e.g. Checkout API" />
        </label>
        <label className="md:col-span-5 flex flex-col gap-1">
          <span className="label">URL</span>
          <input required disabled={disabled} type="url" value={url} onChange={(e) => setUrl(e.target.value)}
            className="field mono" placeholder="https://api.example.com/health" />
        </label>
        <label className="md:col-span-2 flex flex-col gap-1">
          <span className="label">Interval</span>
          <select disabled={disabled} value={interval} onChange={(e) => setIntervalSec(e.target.value)} className="field">
            {INTERVALS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <div className="md:col-span-2">
          <button disabled={busy || disabled} className="btn-primary w-full">{busy ? 'Adding...' : 'Add API'}</button>
        </div>

        <div className="md:col-span-12">
          <button type="button" className="text-sm font-medium" style={{ color: 'var(--info-fg)' }}
            aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
            {advanced ? 'Hide' : 'Show'} advanced: method, headers, body
          </button>
        </div>

        {advanced && (
          <div className="md:col-span-12 flex flex-col gap-4">
            <label className="flex flex-col gap-1" style={{ maxWidth: 260 }}>
              <span className="label">Group (optional)</span>
              <input className="field" list="api-groups" maxLength={40} placeholder="e.g. Production"
                disabled={disabled} value={groupName} onChange={(e) => setGroupName(e.target.value)} />
              <datalist id="api-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
            </label>

            <label className="flex flex-col gap-1" style={{ maxWidth: 200 }}>
              <span className="label">Method</span>
              <select disabled={disabled} className="field" value={method} onChange={(e) => setMethod(e.target.value)}>
                {METHODS.map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <span className="label">Headers</span>
              <HeaderRows rows={rows} onChange={setRows} disabled={disabled} />
              <span className="text-xs muted">
                Use this for API keys, for example Authorization: Bearer ... Headers and body are stored
                encrypted and are never shown again.
              </span>
            </div>

            {canHaveBody && (
              <label className="flex flex-col gap-1">
                <span className="label">Request body</span>
                <textarea className="field mono" rows={4} maxLength={10000} disabled={disabled}
                  placeholder='{"ping": true}' value={body} onChange={(e) => setBody(e.target.value)} />
              </label>
            )}
          </div>
        )}

        {err && <p className="md:col-span-12 text-sm" style={{ color: 'var(--err-fg)' }}>{err}</p>}
      </form>
    </section>
  )
}
