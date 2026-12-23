import { useEffect, useState } from 'react'
import { getMyApis, getMaintenance, createMaintenance, deleteMaintenance, prettyError } from '../lib/api'
import RecurringMaintenance from '../components/RecurringMaintenance'

const DURATIONS = [
  { m: 30, label: '30 minutes' },
  { m: 60, label: '1 hour' },
  { m: 120, label: '2 hours' },
  { m: 240, label: '4 hours' },
  { m: 480, label: '8 hours' },
  { m: 1440, label: '24 hours' },
]

const pad = (n) => String(n).padStart(2, '0')
const toLocalInput = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

const STATE = {
  active: { label: 'In progress', pill: 'pill-info' },
  upcoming: { label: 'Scheduled', pill: 'pill-warn' },
  past: { label: 'Ended', pill: 'pill-paused' },
}

export default function UserMaintenance() {
  const [apis, setApis] = useState([])
  const [windows, setWindows] = useState([])
  const [form, setForm] = useState({ api_id: '', start: toLocalInput(new Date()), minutes: 60, note: '' })
  const [msg, setMsg] = useState(null)       // { kind: 'ok' | 'err', text }
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = () =>
    getMaintenance()
      .then(setWindows)
      .catch((e) => setMsg({ kind: 'err', text: prettyError(e) }))
      .finally(() => setLoading(false))

  useEffect(() => {
    getMyApis().then(setApis).catch(() => {})
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])

  async function schedule(startNow) {
    setMsg(null)
    const start = startNow ? new Date() : new Date(form.start)
    if (Number.isNaN(start.getTime())) return setMsg({ kind: 'err', text: 'Choose a valid start time.' })
    const end = new Date(start.getTime() + Number(form.minutes) * 60000)
    setBusy(true)
    try {
      await createMaintenance({
        api_id: form.api_id ? Number(form.api_id) : null,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        note: form.note.trim() || null,
      })
      setMsg({ kind: 'ok', text: startNow ? 'Maintenance started. Checks are paused.' : 'Maintenance scheduled.' })
      setForm({ ...form, note: '' })
      await load()
    } catch (e) {
      setMsg({ kind: 'err', text: prettyError(e) })
    } finally {
      setBusy(false)
    }
  }

  async function remove(w) {
    const text = w.state === 'active' ? 'End this maintenance now? Checks start again right away.' : 'Cancel this maintenance window?'
    if (!window.confirm(text)) return
    try {
      await deleteMaintenance(w.id)
      await load()
    } catch (e) {
      setMsg({ kind: 'err', text: prettyError(e) })
    }
  }

  const active = windows.filter((w) => w.state === 'active')

  return (
    <div className="flex flex-col gap-6 max-w-4xl">
      <section>
        <h1 className="text-3xl font-bold tracking-tight">Maintenance</h1>
        <p className="text-[13px] muted">
          Planning a deploy? Pause checks while you work, so you get no alerts, no incidents and no
          failed checks counted against your uptime or SLA.
        </p>
      </section>

      {active.length > 0 && (
        <div className="banner banner-warn">
          <span className="material-symbols-outlined" style={{ fontSize: 20 }}>build</span>
          <p className="text-sm">
            Maintenance is in progress for {active.map((w) => w.api_name).join(', ')}. These APIs are not being checked.
          </p>
        </div>
      )}

      <section className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
        <h2 className="font-semibold">Schedule maintenance</h2>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <label className="md:col-span-4 flex flex-col gap-1">
            <span className="label">Which APIs</span>
            <select className="field" value={form.api_id} onChange={(e) => setForm({ ...form, api_id: e.target.value })}>
              <option value="">All my APIs</option>
              {apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="md:col-span-4 flex flex-col gap-1">
            <span className="label">Starts</span>
            <input type="datetime-local" className="field" value={form.start}
              onChange={(e) => setForm({ ...form, start: e.target.value })} />
          </label>
          <label className="md:col-span-4 flex flex-col gap-1">
            <span className="label">For how long</span>
            <select className="field" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })}>
              {DURATIONS.map((d) => <option key={d.m} value={d.m}>{d.label}</option>)}
            </select>
          </label>
          <label className="md:col-span-8 flex flex-col gap-1">
            <span className="label">Note (only you see it)</span>
            <input className="field" maxLength={200} placeholder="e.g. Database upgrade"
              value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
          <div className="md:col-span-4 flex gap-2">
            <button className="btn-primary flex-1" disabled={busy} onClick={() => schedule(false)}>Schedule</button>
            <button className="btn-ghost flex-1" disabled={busy} onClick={() => schedule(true)}>Start now</button>
          </div>
        </div>
        {msg && <p className="text-sm" style={{ color: msg.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{msg.text}</p>}
        <p className="text-xs muted">
          If your public status page is on, visitors see "Maintenance" for these APIs and the planned times.
          Your note is never shown there.
        </p>
      </section>

      <RecurringMaintenance apis={apis} />

      <section className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
        <h2 className="font-semibold">Your windows</h2>
        {loading ? (
          <p className="text-sm muted">Loading...</p>
        ) : windows.length === 0 ? (
          <p className="text-sm muted">Nothing planned. Schedule maintenance above before your next deploy.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>APIs</th><th>From</th><th>Until</th><th>Status</th><th>Note</th><th></th></tr></thead>
              <tbody>
                {windows.map((w) => (
                  <tr key={w.id}>
                    <td className="font-medium">{w.api_name}</td>
                    <td className="mono text-xs">{when(w.starts_at)}</td>
                    <td className="mono text-xs">{when(w.ends_at)}</td>
                    <td><span className={`pill ${STATE[w.state].pill}`}>{STATE[w.state].label}</span></td>
                    <td className="text-[13px]">{w.note || '-'}</td>
                    <td>
                      {w.state !== 'past' && (
                        <button className="btn-sm btn-sm-danger" onClick={() => remove(w)}>
                          {w.state === 'active' ? 'End now' : 'Cancel'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
