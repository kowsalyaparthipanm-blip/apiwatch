import { useState } from 'react'
import { updateNetworkMonitor, prettyError } from '../lib/api'

export default function NetworkSettings({ api }) {
  const [, host = '', port = ''] = api.url.match(/^[a-z]+:\/\/([^:]+)(?::(\d+))?$/) || []
  const [f, setF] = useState({
    name: api.name, host, port, expected_ip: api.keyword || '', interval_seconds: api.interval_seconds,
    timeout_seconds: api.timeout_seconds || '', sla_target: api.sla_target || '',
  })
  const [note, setNote] = useState('')
  const field = (k, label, type = 'text') => (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <input className="field" type={type} step="any" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  )
  const num = (v) => (v === '' ? null : Number(v))
  async function save() {
    setNote('')
    try {
      await updateNetworkMonitor(api.id, {
        ...f, kind: api.check_type, port: num(f.port), interval_seconds: Number(f.interval_seconds),
        timeout_seconds: num(f.timeout_seconds), sla_target: num(f.sla_target),
      })
      setNote('Saved. Reload the page to see the new values everywhere.')
    } catch (e) { setNote(prettyError(e)) }
  }
  return (
    <article className="card card-teal flex flex-col gap-3" style={{ padding: 20, maxWidth: 420 }}>
      {field('name', 'Name')}
      {field('host', 'Host')}
      {api.check_type === 'tcp' ? field('port', 'Port', 'number') : field('expected_ip', 'Expected IP (optional)')}
      {field('interval_seconds', 'Interval (seconds)', 'number')}
      {field('timeout_seconds', 'Timeout (seconds)', 'number')}
      {field('sla_target', 'SLA goal (%)', 'number')}
      <button type="button" className="btn-primary self-start" onClick={save}>Save</button>
      {note && <p className="text-sm" role="status">{note}</p>}
    </article>
  )
}
