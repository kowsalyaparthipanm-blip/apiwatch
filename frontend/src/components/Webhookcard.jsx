import { useEffect, useState } from 'react'
import { getMyWebhook, setMyWebhook, removeMyWebhook, testMyWebhook } from '../lib/api'

export default function WebhookCard() {
  const [info, setInfo] = useState(null)   // { configured, kind, masked }
  const [url, setUrl] = useState('')
  const [msg, setMsg] = useState(null)     // { kind: 'ok' | 'err' | 'warn', text }
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getMyWebhook().then(setInfo).catch(() => setInfo({ configured: false }))
  }, [])

  async function run(fn, okText) {
    setMsg(null)
    setBusy(true)
    try {
      const r = await fn()
      if (okText) setMsg({ kind: 'ok', text: okText })
      return r
    } catch (e) {
      setMsg({ kind: e.retryAfter ? 'warn' : 'err', text: e.message })
    } finally {
      setBusy(false)
    }
  }

  async function onSave(e) {
    e.preventDefault()
    const r = await run(() => setMyWebhook(url.trim()), 'Saved. Use "Send test message" to check it.')
    if (r) { setInfo(r); setUrl('') }
  }

  async function onTest() {
    const r = await run(() => testMyWebhook())
    if (!r) return
    setMsg(r.ok
      ? { kind: 'ok', text: 'Test message sent. Check your channel.' }
      : { kind: 'err', text: `Could not deliver the message: ${r.error}` })
  }

  async function onRemove() {
    if (!window.confirm('Stop sending alerts to this webhook?')) return
    const r = await run(async () => { await removeMyWebhook(); return true }, 'Webhook removed.')
    if (r) setInfo({ configured: false })
  }

  const color = (k) => (k === 'ok' ? 'var(--ok-fg)' : k === 'warn' ? 'var(--warn-fg)' : 'var(--err-fg)')

  return (
    <section className="card card-amber flex flex-col gap-4" style={{ padding: 24 }}>
      <header>
        <h2 className="font-semibold">Slack / Discord alerts</h2>
        <p className="text-xs muted mt-1">
          Get a message in your channel when one of your APIs has an incident and when it recovers.
          Paste an incoming webhook URL from Slack (hooks.slack.com) or Discord (discord.com).
          Other addresses are not accepted.
        </p>
      </header>

      {info?.configured && (
        <div className="inset flex flex-wrap items-center justify-between gap-3" style={{ padding: 12 }}>
          <div className="min-w-0">
            <p className="text-sm font-medium capitalize">Connected: {info.kind}</p>
            <p className="mono text-xs muted break-all">{info.masked}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-sm" disabled={busy} onClick={onTest}>Send test message</button>
            <button type="button" className="btn-sm btn-sm-danger" disabled={busy} onClick={onRemove}>Remove</button>
          </div>
        </div>
      )}

      <form onSubmit={onSave} className="flex flex-col sm:flex-row gap-3 sm:items-end">
        <label className="flex flex-col gap-1.5 flex-1">
          <span className="label">{info?.configured ? 'Replace webhook URL' : 'Webhook URL'}</span>
          <input type="url" required className="field mono" maxLength={500} autoComplete="off"
            placeholder="https://hooks.slack.com/services/..." value={url}
            onChange={(e) => setUrl(e.target.value)} />
        </label>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
      </form>

      <p className="text-xs muted">
        The URL works like a password, so it is never shown again after you save it.
      </p>
      {msg && <p className="text-sm" style={{ color: color(msg.kind) }}>{msg.text}</p>}
    </section>
  )
}
