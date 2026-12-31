import { useState } from 'react'
import { subscribeStatus, subscriptionAction } from '../lib/api'

const fromHash = () => {
  const m = window.location.hash.match(/^#(confirm|unsubscribe)=([0-9]+)\.([0-9a-f]{64})$/)
  return m && { action: m[1], id: Number(m[2]), sig: m[3] }
}

export default function SubscribeBox({ slug }) {
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(fromHash)
  const [note, setNote] = useState('')

  async function run(job) {
    setNote('')
    try { await job() } catch (e) { setNote(e.message) }
  }
  const submit = (e) => {
    e.preventDefault()
    run(async () => { setNote((await subscribeStatus(slug, email)).message); setEmail('') })
  }
  const act = () => run(async () => {
    await subscriptionAction(pending)
    setNote(pending.action === 'confirm' ? 'You are subscribed.' : 'You are unsubscribed.')
    setPending(null)
    window.history.replaceState(null, '', window.location.pathname)
  })

  return (
    <section className="card card-indigo flex flex-col gap-3" style={{ padding: 20 }}>
      <h2 className="font-semibold">Get email updates</h2>
      {pending ? (
        <button type="button" className="btn-primary self-start" onClick={act}>
          {pending.action === 'confirm' ? 'Confirm subscription' : 'Unsubscribe'}
        </button>
      ) : (
        <form onSubmit={submit} className="flex flex-wrap gap-2">
          <input type="email" required className="field" style={{ maxWidth: 260 }} placeholder="you@example.com"
            aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn-primary">Subscribe</button>
        </form>
      )}
      {note && <p className="text-sm" role="status">{note}</p>}
    </section>
  )
}
