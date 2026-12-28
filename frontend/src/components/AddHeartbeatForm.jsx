import { useState } from 'react'
import { createHeartbeat, prettyError } from '../lib/api'
import HeartbeatSnippets from './HeartbeatSnippets'

const EVERY = [[60, "1 minute"], [300, "5 minutes"], [900, "15 minutes"], [1800, "30 minutes"], [3600, "1 hour"], [21600, "6 hours"], [43200, "12 hours"], [86400, "1 day"], [604800, "1 week"]]
const GRACE = [[0, "None"], [60, "1 minute"], [300, "5 minutes"], [900, "15 minutes"], [1800, "30 minutes"], [3600, "1 hour"], [10800, "3 hours"]]

export default function AddHeartbeatForm({ onAdded }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [every, setEvery] = useState(3600)
  const [grace, setGrace] = useState(300)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [created, setCreated] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const res = await createHeartbeat({ name: name.trim(), interval_seconds: Number(every), grace_seconds: Number(grace) })
      setCreated(res)
      setName('')
      onAdded && onAdded()
    } catch (err) { setError(prettyError(err)) } finally { setBusy(false) }
  }

  if (!open) {
    return (
      <section className="card card-teal flex flex-wrap items-center justify-between gap-3" style={{ padding: 20 }}>
        <div>
          <h2 className="font-semibold">Monitor a cron job or backup</h2>
          <p className="text-xs muted mt-1">Your job pings APIWatch when it runs. If a ping does not arrive on time, you get an alert.</p>
        </div>
        <button className="btn-ghost" onClick={() => setOpen(true)}>Add heartbeat monitor</button>
      </section>
    )
  }
  return (
    <section className="card card-teal flex flex-col gap-4" style={{ padding: 24 }} aria-label="Add heartbeat monitor">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Add heartbeat monitor</h2>
          <p className="text-xs muted mt-1">APIWatch gives you a secret URL. Call it at the end of your job. One missed ping opens an incident.</p>
        </div>
        <button className="btn-sm" onClick={() => { setOpen(false); setCreated(null) }}>Close</button>
      </header>
      {!created && (
        <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <label className="md:col-span-5 flex flex-col gap-1">
            <span className="label">Name</span>
            <input className="field" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nightly backup" />
          </label>
          <label className="md:col-span-3 flex flex-col gap-1">
            <span className="label">Job runs every</span>
            <select className="field" value={every} onChange={(e) => setEvery(e.target.value)}>
              {EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="md:col-span-2 flex flex-col gap-1">
            <span className="label">Grace time</span>
            <select className="field" value={grace} onChange={(e) => setGrace(e.target.value)}>
              {GRACE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <div className="md:col-span-2"><button className="btn-primary w-full" disabled={busy}>Create</button></div>
        </form>
      )}
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {created && (
        <div className="flex flex-col gap-3">
          <p className="text-sm" style={{ color: 'var(--ok-fg)' }}>Created "{created.api.name}". Add the URL below to your job.</p>
          <HeartbeatSnippets path={created.path} />
          <div><button className="btn-ghost" onClick={() => setCreated(null)}>Add another</button></div>
        </div>
      )}
    </section>
  )
}
