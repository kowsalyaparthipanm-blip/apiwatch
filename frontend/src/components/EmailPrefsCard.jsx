import { useEffect, useState } from 'react'
import { getPreferences, updatePreferences, sendSummaryTest, prettyError } from '../lib/api'

export default function EmailPrefsCard() {
  const [prefs, setPrefs] = useState(null)   // { weekly_summary, email_configured }
  const [msg, setMsg] = useState(null)       // { kind: 'ok' | 'warn' | 'err', text }
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getPreferences().then(setPrefs).catch(() => setPrefs({ weekly_summary: true, email_configured: true }))
  }, [])

  async function toggle(e) {
    setMsg(null)
    const next = e.target.checked
    setPrefs({ ...prefs, weekly_summary: next })
    try {
      setPrefs(await updatePreferences({ weekly_summary: next }))
    } catch (err) {
      setPrefs({ ...prefs, weekly_summary: !next })
      setMsg({ kind: 'err', text: prettyError(err) })
    }
  }

  async function sample() {
    setMsg(null)
    setBusy(true)
    try {
      await sendSummaryTest()
      setMsg({ kind: 'ok', text: 'Sample sent. It should arrive in a minute.' })
    } catch (err) {
      setMsg({ kind: err.retryAfter ? 'warn' : 'err', text: prettyError(err) })
    } finally {
      setBusy(false)
    }
  }

  const color = (k) => (k === 'ok' ? 'var(--ok-fg)' : k === 'warn' ? 'var(--warn-fg)' : 'var(--err-fg)')
  if (!prefs) return null

  return (
    <section className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
      <header>
        <h2 className="font-semibold">Email</h2>
        <p className="text-xs muted mt-1">
          A short summary every Monday: uptime, slow spots, incidents, your SLA goal and SSL warnings for your own APIs.
        </p>
      </header>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={prefs.weekly_summary} onChange={toggle} />
        <span className="text-sm">Send me the weekly summary</span>
      </label>
      {!prefs.email_configured && (
        <p className="text-xs" style={{ color: 'var(--warn-fg)' }}>
          Email is not set up on this server yet, so nothing is sent until your admin configures it.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-sm" disabled={busy} onClick={sample}>
          {busy ? 'Sending...' : 'Send me a sample now'}
        </button>
        {msg && <span className="text-sm" style={{ color: color(msg.kind) }}>{msg.text}</span>}
      </div>
    </section>
  )
}
