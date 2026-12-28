import { useEffect, useState } from 'react'
import { describeTarget } from '../lib/target'
import { Link } from 'react-router-dom'
import Modal from '../components/Modal'
import BulkBar from '../components/BulkBar'
import { getAdminApis, getAdminReport, getAdminRisk, updateApi, deleteApi, bulkApis } from '../lib/api'

const METHODS = ['GET', 'POST', 'HEAD', 'PUT', 'DELETE']
const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }

function statusOf(api, rep) {
  if (!api.is_active) return { label: 'Paused', pill: 'pill-paused' }
  if (!rep || !rep.total_checks) return { label: 'No data', pill: 'pill-paused' }
  if (rep.uptime_percent < 90) return { label: 'Down', pill: 'pill-err' }
  if (rep.uptime_percent < 99 || rep.avg_ms > 1500) return { label: 'Degraded', pill: 'pill-warn' }
  return { label: 'Up', pill: 'pill-ok' }
}

export default function AdminApis() {
  const [apis, setApis] = useState([])
  const [reports, setReports] = useState({})
  const [risks, setRisks] = useState({})
  const [q, setQ] = useState('')
  const [error, setError] = useState(null)
  const [edit, setEdit] = useState(null)
  const [form, setForm] = useState({})
  const [formErr, setFormErr] = useState(null)
  const [sel, setSel] = useState(new Set())
  const [notice, setNotice] = useState(null)

  async function load() {
    try {
      setApis(await getAdminApis())
      const rep = await getAdminReport(1)
      setReports(Object.fromEntries(rep.apis.map((r) => [r.api_id, r])))
    } catch (e) { setError(e.message) }
  }
  useEffect(() => {
    load()
    getAdminRisk().then((l) => setRisks(Object.fromEntries(l.map((r) => [r.api_id, r])))).catch(() => {})
  }, [])

  async function run(fn) {
    setError(null)
    try { await fn(); await load() } catch (e) { setError(e.message) }
  }

  const toggle = (a) => run(() => updateApi(a.id, { is_active: !a.is_active }))
  const remove = (a) => {
    if (!window.confirm(`Delete "${a.name}" and all its data?`)) return
    run(() => deleteApi(a.id))
  }

  function openEdit(a) {
    setEdit(a)
    setForm({ name: a.name, url: a.url, method: a.method || 'GET', interval_seconds: a.interval_seconds })
    setFormErr(null)
  }

  async function bulk(action) {
    if (action === 'delete' && !window.confirm(`Delete ${sel.size} API(s) and all their data?`)) return
    setError(null)
    setNotice(null)
    try {
      const r = await bulkApis([...sel], action)
      setNotice(`${r.done} done${r.skipped.length ? `, ${r.skipped.length} skipped` : ''}.`)
      setSel(new Set())
      await load()
    } catch (e) { setError(e.message) }
  }

  async function save(e) {
    e.preventDefault()
    setFormErr(null)
    try {
      await updateApi(edit.id, { ...form, interval_seconds: Number(form.interval_seconds) })
      setEdit(null)
      load()
    } catch (err) { setFormErr(err.message) }
  }

  const rows = apis.filter((a) =>
    `${a.name} ${a.url} ${a.owner || ''}`.toLowerCase().includes(q.toLowerCase()))

  const allSelected = rows.length > 0 && rows.every((a) => sel.has(a.id))
  function toggleOne(id) {
    const next = new Set(sel)
    next.has(id) ? next.delete(id) : next.add(id)
    setSel(next)
  }
  const toggleAll = () => setSel(allSelected ? new Set() : new Set(rows.map((a) => a.id)))

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">All Monitored APIs</h1>
          <p className="text-[13px] muted">Inspect, edit, pause, or remove any monitored endpoint across all accounts.</p>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} className="field sm:w-64" placeholder="Search name, URL or owner" />
      </div>
      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {notice && <p className="text-sm" style={{ color: 'var(--ok-fg)' }}>{notice}</p>}

      <BulkBar
        count={sel.size}
        onClear={() => setSel(new Set())}
        actions={[
          { label: 'Pause', tone: 'btn-sm-warn', onClick: () => bulk('pause') },
          { label: 'Resume', tone: 'btn-sm-primary', onClick: () => bulk('resume') },
          { label: 'Delete', tone: 'btn-sm-danger', onClick: () => bulk('delete') },
        ]}
      />

      <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all APIs" />
                </th>
                <th>API endpoint</th><th>Owner</th><th>Status</th><th>Risk</th><th>Interval</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const s = statusOf(a, reports[a.id])
                const r = risks[a.id]
                return (
                  <tr key={a.id}>
                    <td>
                      <input type="checkbox" checked={sel.has(a.id)} onChange={() => toggleOne(a.id)}
                        aria-label={`Select ${a.name}`} />
                    </td>
                    <td>
                      <Link to={`/apis/${a.id}`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                      <p className="mono text-xs muted break-all">{describeTarget(a)}</p>
                    </td>
                    <td className="text-xs muted">{a.owner ?? '-'}</td>
                    <td><span className={`pill ${s.pill}`}>{s.label}</span></td>
                    <td>
                      {!a.is_active ? <span className="muted">-</span>
                        : r?.ready ? <span className={`pill ${RISK_PILL[r.risk_level]}`}>{r.risk_level} ({r.risk_score})</span>
                        : <span className="pill pill-paused">Learning</span>}
                    </td>
                    <td className="mono text-xs">{a.interval_seconds}s</td>
                    <td>
                      <div className="flex gap-2">
                        <button className="btn-sm btn-sm-primary" onClick={() => openEdit(a)}>Edit</button>
                        <button className="btn-sm btn-sm-warn" onClick={() => toggle(a)}>
                          {a.is_active ? 'Pause' : 'Resume'}
                        </button>
                        <button className="btn-sm btn-sm-danger" onClick={() => remove(a)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="text-sm muted">No APIs match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </article>

      {edit && (
        <Modal title="Edit API endpoint" onClose={() => setEdit(null)}>
          <form onSubmit={save} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="label">Name</span>
              <input required className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="label">URL</span>
              <input required className="field mono" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="label">Method</span>
                <select className="field" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                  {METHODS.map((m) => <option key={m}>{m}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="label">Interval (seconds, min 10)</span>
                <input type="number" min="10" required className="field" value={form.interval_seconds}
                  onChange={(e) => setForm({ ...form, interval_seconds: e.target.value })} />
              </label>
            </div>
            {formErr && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{formErr}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
              <button className="btn-primary">Save changes</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
