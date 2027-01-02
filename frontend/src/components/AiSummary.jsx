import { useState } from 'react'
import { getIncidentSummary, prettyError } from '../lib/api'

export default function AiSummary({ incidentId }) {
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run() {
    setBusy(true)
    setError('')
    try { setResult(await getIncidentSummary(incidentId)) } catch (e) { setError(prettyError(e)) } finally { setBusy(false) }
  }

  return (
    <article className="card card-indigo flex flex-col gap-2" style={{ padding: 20 }}>
      <h2 className="font-semibold">Incident summary</h2>
      {result && <p className="text-sm" style={{ whiteSpace: 'pre-wrap' }}>{result.text}</p>}
      {result && <span className="text-xs muted">{result.ai ? 'Written by AI. Check it before sharing.' : 'Basic facts (AI not available).'}</span>}
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
      <button type="button" className="btn-sm self-start" disabled={busy} onClick={run}>{busy ? 'Working…' : 'Summarise'}</button>
    </article>
  )
}
