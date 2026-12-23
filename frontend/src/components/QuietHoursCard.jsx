import { useEffect, useState } from 'react'
import { getPreferences, updatePreferences, prettyError } from '../lib/api'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const pad = (h) => `${String(h).padStart(2, '0')}:00`

function zones(current) {
  let list = ['UTC']
  try { list = Intl.supportedValuesOf('timeZone') } catch { /* older browsers */ }
  if (!list.includes('UTC')) list = ['UTC', ...list]
  if (current && !list.includes(current)) list = [current, ...list]
  return list
}

export default function QuietHoursCard() {
  const [p, setP] = useState(null)
  const [msg, setMsg] = useState(null)   // { kind: 'ok' | 'err', text }
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getPreferences().then(setP).catch(() => {})
  }, [])
  if (!p) return null

  const browserTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return 'UTC' } })()
  const set = (k) => (e) => setP({ ...p, [k]: ['quiet_start', 'quiet_end'].includes(k) ? Number(e.target.value) : e.target.value })

  async function save(e) {
    e.preventDefault()
    setMsg(null)
    setBusy(true)
    try {
      setP(await updatePreferences({
        quiet_enabled: p.quiet_enabled, quiet_start: p.quiet_start, quiet_end: p.quiet_end, tz: p.tz,
      }))
      setMsg({ kind: 'ok', text: 'Saved.' })
    } catch (err) {
      setMsg({ kind: 'err', text: prettyError(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
      <header>
        <h2 className="font-semibold">Quiet hours</h2>
        <p className="text-xs muted mt-1">
          At night we skip emails and Slack/Discord messages. Incidents are still recorded and the bell
          in the app still rings, so you see everything in the morning.
        </p>
      </header>

      <label className="flex items-center gap-2">
        <input type="checkbox" checked={p.quiet_enabled}
          onChange={(e) => setP({ ...p, quiet_enabled: e.target.checked })} />
        <span className="text-sm">Turn on quiet hours</span>
        {p.quiet_enabled && p.quiet_now && <span className="pill pill-info">Quiet right now</span>}
      </label>

      {p.quiet_enabled && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="flex flex-col gap-1">
            <span className="label">From</span>
            <select className="field" value={p.quiet_start} onChange={set('quiet_start')}>
              {HOURS.map((h) => <option key={h} value={h}>{pad(h)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Until</span>
            <select className="field" value={p.quiet_end} onChange={set('quiet_end')}>
              {HOURS.map((h) => <option key={h} value={h}>{pad(h)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Time zone</span>
            <select className="field" value={p.tz} onChange={set('tz')}>
              {zones(p.tz).map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
            {browserTz !== p.tz && (
              <button type="button" className="text-xs underline text-left" style={{ color: 'var(--info-fg)' }}
                onClick={() => setP({ ...p, tz: browserTz })}>Use my browser time zone ({browserTz})</button>
            )}
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
        {msg && <span className="text-sm" style={{ color: msg.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</span>}
      </div>
    </form>
  )
}
