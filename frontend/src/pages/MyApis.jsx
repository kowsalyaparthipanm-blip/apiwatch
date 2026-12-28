import { useEffect, useState } from 'react'
import { describeTarget } from '../lib/target'
import { Link } from 'react-router-dom'
import { getQuota, getRiskSummary } from '../lib/api'
import { loadApisWithMetrics, addApi } from '../lib/userApi'
import { getStatus, STATUS, RISK_PILL, ms } from '../lib/status'

const INTERVALS = [
  { value: 30, label: '30s' },
  { value: 60, label: '1m' },
  { value: 300, label: '5m' },
]

function AddApiForm({ onAdded, disabled }) {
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
      await addApi({ name, url, method: 'GET', interval_seconds: Number(interval) })
      setName('')
      setUrl('')
      onAdded()
    } catch (ex) {
      setErr(ex.message.includes('Error 422') ? 'Invalid input: the URL must start with http:// or https://' : ex.message)
    } finally { setBusy(false) }
  }

  return (
    <section className="card card-indigo">
      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <label className="md:col-span-3 flex flex-col gap-1">
          <span className="label">Name</span>
          <input required value={name} onChange={(e) => setName(e.target.value)}
            className="field" placeholder="e.g. Checkout API" />
        </label>
        <label className="md:col-span-5 flex flex-col gap-1">
          <span className="label">URL</span>
          <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)}
            className="field mono" placeholder="https://api.example.com/health" />
        </label>
        <label className="md:col-span-2 flex flex-col gap-1">
          <span className="label">Check every</span>
          <select value={interval} onChange={(e) => setIntervalSec(e.target.value)} className="field">
            {INTERVALS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <div className="md:col-span-2">
          <button disabled={busy || disabled} className="btn-primary w-full">{busy ? 'Adding...' : 'Add API'}</button>
        </div>
        {err && <p className="md:col-span-12 text-sm" style={{ color: 'var(--err-fg)' }}>{err}</p>}
      </form>
    </section>
  )
}

export default function MyApis() {
  const [apis, setApis] = useState([])
  const [risks, setRisks] = useState({})
  const [quota, setQuota] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  async function load() {
    try {
      setApis(await loadApisWithMetrics())
      setError(null)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
    getQuota().then(setQuota).catch(() => {})
    getRiskSummary().then(setRisks).catch(() => {})
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [])

  const full = quota && quota.quota != null && quota.used >= quota.quota

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My APIs</h1>
          <p className="text-[13px] muted">
            Add APIs to monitor. Editing, pausing and deleting are done by an admin.
          </p>
        </div>
        {quota && quota.quota != null && (
          <span className="pill pill-plain text-sm" style={{ padding: '6px 14px' }}>
            APIs used: <b className="mono">{quota.used} / {quota.quota}</b>
          </span>
        )}
      </div>

      {full && (
        <p className="banner banner-warn">
          You have reached your API limit ({quota.quota}). Contact the admin to raise it.
        </p>
      )}
      <AddApiForm disabled={full} onAdded={load} />

      {error && <p style={{ color: 'var(--err-fg)' }}>Error: {error}</p>}
      {loading && <p className="muted">Loading your APIs...</p>}
      {!loading && apis.length === 0 && !error && (
        <p className="muted">No APIs yet. Add your first API above.</p>
      )}

      {apis.length > 0 && (
        <article className="card card-teal overflow-hidden" style={{ padding: 0 }}>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>API</th><th>Status</th><th>Risk</th><th>Uptime (24h)</th>
                  <th>Avg</th><th>P95</th><th>Checks (24h)</th><th>Every</th>
                </tr>
              </thead>
              <tbody>
                {apis.map((a) => {
                  const status = a.is_active ? getStatus(a.metrics?.['1h']) : 'paused'
                  const m = a.metrics?.['24h']
                  const risk = risks[a.id]
                  return (
                    <tr key={a.id}>
                      <td>
                        <Link to={`/apis/${a.id}`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                        <div className="mono text-xs muted break-all">{describeTarget(a)}</div>
                      </td>
                      <td><span className={`pill ${STATUS[status].pill}`}>{STATUS[status].label}</span></td>
                      <td>
                        {!a.is_active ? '-' : risk?.ready
                          ? <span className={`pill ${RISK_PILL[risk.risk_level]}`}>{risk.risk_level} ({risk.risk_score})</span>
                          : <span className="pill pill-paused">Learning</span>}
                      </td>
                      <td className="mono">{m?.uptime_percent != null ? `${m.uptime_percent}%` : '-'}</td>
                      <td className="mono">{ms(m?.avg_ms)}</td>
                      <td className="mono">{ms(m?.p95_ms)}</td>
                      <td className="mono">{m?.total_checks?.toLocaleString() ?? '-'}</td>
                      <td className="mono text-xs">{a.interval_seconds}s</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </article>
      )}
    </>
  )
}
