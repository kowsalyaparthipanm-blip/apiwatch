import { useState } from 'react'
import { apiFetch } from '../lib/api'

const INTERVALS = [
  { value: 30, label: '30s' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
]

export default function AddApiForm({ onAdded }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [interval, setIntervalSec] = useState(30)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      const res = await apiFetch('/apis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url, method: 'GET', interval_seconds: Number(interval) }),
      })
      if (!res.ok) {
        let msg = 'Invalid input: URL must start with http:// or https://'
        try {
          const d = await res.json()
          if (typeof d.detail === 'string') msg = d.detail // e.g. quota reached
        } catch {
          // keep default message
        }
        throw new Error(msg)
      }
      setName('')
      setUrl('')
      onAdded()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card card-indigo">
      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <label className="md:col-span-3 flex flex-col gap-1">
          <span className="label">Name</span>
          <input required value={name} onChange={(e) => setName(e.target.value)} className="field" placeholder="e.g. Checkout API" />
        </label>
        <label className="md:col-span-5 flex flex-col gap-1">
          <span className="label">URL</span>
          <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)}
            className="field mono" placeholder="https://api.example.com/health" />
        </label>
        <label className="md:col-span-2 flex flex-col gap-1">
          <span className="label">Interval</span>
          <select value={interval} onChange={(e) => setIntervalSec(e.target.value)} className="field">
            {INTERVALS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <div className="md:col-span-2">
          <button disabled={busy} className="btn-primary w-full">{busy ? 'Adding...' : 'Add API'}</button>
        </div>
        {err && <p className="md:col-span-12 text-sm" style={{ color: 'var(--err-fg)' }}>{err}</p>}
      </form>
    </section>
  )
}
