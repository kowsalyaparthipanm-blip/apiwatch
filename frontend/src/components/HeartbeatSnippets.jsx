import { useState } from 'react'
import { API_BASE } from '../lib/api'

// Copy-paste examples for the ping URL. The URL is a secret: anyone who has it can send pings.
export default function HeartbeatSnippets({ path }) {
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState(false)
  const url = `${API_BASE}${path}`
  const masked = url.replace(/\/hb\/.+$/, '/hb/' + '\u2022'.repeat(22))
  const shownUrl = shown ? url : masked

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* ignore */ }
  }

  const lines = [
    ['Every 5 minutes with cron', `*/5 * * * * curl -fsS -m 10 --retry 3 ${shown ? url : masked} > /dev/null`],
    ['At the end of a script', `curl -fsS -m 10 --retry 3 ${shown ? url : masked}`],
    ['Tell APIWatch the job failed', `curl -fsS -m 10 "${shown ? url : masked}?status=fail"`],
    ['Send how long it ran (ms)', `curl -fsS -m 10 "${shown ? url : masked}?duration_ms=1234"`],
  ]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <code className="mono text-xs inset break-all" style={{ padding: '8px 10px', flex: '1 1 260px' }} data-testid="ping-url">{shownUrl}</code>
        <button type="button" className="btn-sm" onClick={() => setShown((s) => !s)}>{shown ? 'Hide' : 'Show'}</button>
        <button type="button" className="btn-sm" onClick={() => copy(url)}>{copied ? 'Copied' : 'Copy URL'}</button>
      </div>
      <p className="text-xs muted">Keep this URL private. Anyone who has it can send pings. If it leaks, use "Create a new URL".</p>
      <ul className="flex flex-col gap-2">
        {lines.map(([label, cmd]) => (
          <li key={label} className="flex flex-col gap-1">
            <span className="text-xs muted">{label}</span>
            <code className="mono text-xs inset break-all" style={{ padding: '6px 10px' }}>{cmd}</code>
          </li>
        ))}
      </ul>
    </div>
  )
}
