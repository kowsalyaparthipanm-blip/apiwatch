import { useState } from 'react'
import { listChannels, setRuleTargets, prettyError } from '../lib/api'

const NAMES = { slack: 'Slack', discord: 'Discord', teams: 'Teams', telegram: 'Telegram', webhook: 'Webhook' }

export default function RuleTargets({ rule }) {
  const [channels, setChannels] = useState(null)
  const [picked, setPicked] = useState(rule.channel_ids ?? null)
  const [error, setError] = useState('')

  const open = () => listChannels().then(setChannels).catch((e) => setError(prettyError(e)))
  async function toggle(id) {
    const now = picked ?? channels.map((c) => c.id)
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id]
    try { await setRuleTargets(rule.id, next); setPicked(next); setError('') } catch (e) { setError(prettyError(e)) }
  }
  if (!channels) return <button type="button" className="btn-sm" onClick={open}>Channels</button>
  return (
    <span className="flex flex-wrap gap-2 text-xs">
      {channels.length === 0 && <span className="muted">No extra channels</span>}
      {channels.map((c) => (
        <label key={c.id} className="flex items-center gap-1">
          <input type="checkbox" checked={picked === null || picked.includes(c.id)} onChange={() => toggle(c.id)} />
          {NAMES[c.kind]}
        </label>
      ))}
      {error && <span style={{ color: 'var(--err-fg)' }}>{error}</span>}
    </span>
  )
}
