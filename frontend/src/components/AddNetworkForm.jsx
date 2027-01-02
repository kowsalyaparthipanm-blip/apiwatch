import { useState } from 'react'
import { createNetworkMonitor, prettyError } from '../lib/api'

const EMPTY = { name: '', kind: 'tcp', host: '', port: '', expected_ip: '', record_type: 'IP', interval_seconds: 60 }

export default function AddNetworkForm({ onAdded }) {
  const [f, setF] = useState(EMPTY)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = (k, label, extra) => (
    <input className="field" style={{ flex: '1 1 160px' }} placeholder={label} aria-label={label}
      value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
  )
  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await createNetworkMonitor({ ...f, port: f.kind === 'tcp' ? Number(f.port) || null : null,
        expected_ip: f.kind === 'dns' ? f.expected_ip : '', interval_seconds: Number(f.interval_seconds) })
      setF(EMPTY)
      onAdded && onAdded()
    } catch (err) { setError(prettyError(err)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="card card-amber flex flex-col gap-3" style={{ padding: 20 }}>
      <h2 className="font-semibold">Add a TCP port or DNS monitor</h2>
      <div className="flex flex-wrap gap-3">
        <select className="field" style={{ width: 130 }} aria-label="Monitor type" value={f.kind}
          onChange={(e) => setF({ ...f, kind: e.target.value })}>
          <option value="tcp">TCP port</option><option value="dns">DNS</option>
        </select>
        {input('name', 'Name', { required: true, maxLength: 100 })}
        {input('host', 'Host, e.g. db.example.com', { required: true })}
        {f.kind === 'tcp'
          ? input('port', 'Port', { required: true, type: 'number', min: 1, max: 65535 })
          : <>
          <select className="field" style={{ width: 120 }} aria-label="Record type" value={f.record_type}
            onChange={(e) => setF({ ...f, record_type: e.target.value })}>
            {['IP', 'MX', 'CNAME', 'TXT'].map((t) => <option key={t}>{t}</option>)}
          </select>
          {input('expected_ip', f.record_type === 'IP' ? 'Expected IP (optional)' : 'Expected value', { required: f.record_type !== 'IP' })}
        </>}
        {input('interval_seconds', 'Interval (seconds)', { type: 'number', min: 30, max: 86400 })}
        <button className="btn-primary" disabled={busy}>Add monitor</button>
      </div>
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
    </form>
  )
}
