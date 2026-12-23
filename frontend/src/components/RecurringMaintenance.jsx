import { useEffect, useState } from 'react'
import { getSchedules, createSchedule, toggleSchedule, deleteSchedule, prettyError } from '../lib/api'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DURATIONS = [
  { m: 30, label: '30 minutes' }, { m: 60, label: '1 hour' }, { m: 120, label: '2 hours' },
  { m: 240, label: '4 hours' }, { m: 480, label: '8 hours' }, { m: 1440, label: '24 hours' },
]
const pad = (n) => String(n).padStart(2, '0')
const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-')
const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }

export default function RecurringMaintenance({ apis }) {
  const [rows, setRows] = useState(null)
  const [form, setForm] = useState({ api_id: '', days: [6], time: '02:00', minutes: 60, tz: browserTz(), note: '' })
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = () => getSchedules().then((r) => setRows(Array.isArray(r) ? r : [])).catch((e) => { setRows([]); setMsg({ kind: 'err', text: prettyError(e) }) })
  useEffect(() => { load() }, [])

  const toggleDay = (d) =>
    setForm((f) => ({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort() }))

  async function add(e) {
    e.preventDefault()
    setMsg(null)
    if (form.days.length === 0) return setMsg({ kind: 'err', text: 'Pick at least one day.' })
    const [h, m] = form.time.split(':').map(Number)
    if (Number.isNaN(h) || Number.isNaN(m)) return setMsg({ kind: 'err', text: 'Choose a start time.' })
    setBusy(true)
    try {
      await createSchedule({
        api_id: form.api_id ? Number(form.api_id) : null,
        days: form.days, start_minute: h * 60 + m, duration_minutes: Number(form.minutes),
        tz: form.tz.trim() || null, note: form.note.trim() || null,
      })
      setMsg({ kind: 'ok', text: 'Recurring maintenance saved.' })
      setForm((f) => ({ ...f, note: '' }))
      await load()
    } catch (err) { setMsg({ kind: 'err', text: prettyError(err) }) } finally { setBusy(false) }
  }

  async function run(fn) {
    setMsg(null)
    try { await fn(); await load() } catch (err) { setMsg({ kind: 'err', text: prettyError(err) }) }
  }

  return (
    <section className="card card-pink flex flex-col gap-4" style={{ padding: 24 }} aria-label="Recurring maintenance">
      <header>
        <h2 className="font-semibold">Recurring maintenance</h2>
        <p className="text-xs muted mt-1">
          A weekly slot, for example every Sunday 02:00 for one hour. Checks pause automatically each time, in the time zone you choose.
        </p>
      </header>
      <form onSubmit={add} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <label className="md:col-span-4 flex flex-col gap-1">
          <span className="label">Which APIs</span>
          <select className="field" value={form.api_id} onChange={(e) => setForm({ ...form, api_id: e.target.value })}>
            <option value="">All my APIs</option>
            {apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="md:col-span-2 flex flex-col gap-1">
          <span className="label">Start time</span>
          <input type="time" className="field" required value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
        </label>
        <label className="md:col-span-3 flex flex-col gap-1">
          <span className="label">For how long</span>
          <select className="field" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })}>
            {DURATIONS.map((d) => <option key={d.m} value={d.m}>{d.label}</option>)}
          </select>
        </label>
        <label className="md:col-span-3 flex flex-col gap-1">
          <span className="label">Time zone</span>
          <input className="field" value={form.tz} maxLength={64} onChange={(e) => setForm({ ...form, tz: e.target.value })}
            placeholder="e.g. Asia/Kolkata" />
        </label>
        <fieldset className="md:col-span-8 flex flex-col gap-1">
          <legend className="label">Days</legend>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((name, i) => (
              <button type="button" key={name} aria-pressed={form.days.includes(i)}
                className={form.days.includes(i) ? 'btn-sm btn-sm-primary' : 'btn-sm'} onClick={() => toggleDay(i)}>
                {name}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="md:col-span-4 flex flex-col gap-1">
          <span className="label">Note (only you see it)</span>
          <input className="field" maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="e.g. Weekly backup" />
        </label>
        <div className="md:col-span-12">
          <button className="btn-primary" disabled={busy}>Save recurring maintenance</button>
        </div>
      </form>
      {msg && <p className="text-sm" style={{ color: msg.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</p>}

      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>APIs</th><th>When</th><th>Next / now</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="font-medium">{s.api_name}</td>
                  <td className="text-sm">{s.days_label} at {hhmm(s.start_minute)} for {s.duration_minutes} min <span className="muted">({s.tz})</span></td>
                  <td className="mono text-xs">{s.running ? `Running until ${when(s.running_until)}` : (s.is_active ? when(s.next_start) : '-')}</td>
                  <td>
                    <span className={`pill ${s.running ? 'pill-info' : s.is_active ? 'pill-ok' : 'pill-paused'}`}>
                      {s.running ? 'In progress' : s.is_active ? 'On' : 'Paused'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    <span className="flex gap-2">
                      <button className="btn-sm" onClick={() => run(() => toggleSchedule(s.id))}>{s.is_active ? 'Pause' : 'Resume'}</button>
                      <button className="btn-sm btn-sm-danger" onClick={() => { if (window.confirm('Delete this recurring schedule?')) run(() => deleteSchedule(s.id)) }}>Delete</button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
