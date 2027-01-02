import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from 'recharts'
import {
  apiFetch, getRules, createRule, toggleRule, deleteRule, getIncidents, checkNow,
} from '../lib/api'
import PerformanceAnalysis from '../components/PerformanceAnalysis'
import SlaPanel from '../components/SlaPanel'
import { sslInfo } from '../lib/ssl'
import NetworkSettings from '../components/NetworkSettings'
import ApiOptionsPanel from '../components/ApiOptionsPanel'
import RiskPanel from '../components/RiskPanel'
import ForecastPanel from '../components/ForecastPanel'
import { fmtDuration } from '../lib/format'
import HeartbeatPanel from '../components/HeartbeatPanel'
import { describeTarget, isHeartbeat } from '../lib/target'

const RANGES = [
  { label: '1h', hours: 1 },
  { label: '6h', hours: 6 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
]

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'insights', label: 'Insights' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'sla', label: 'SLA' },
  { key: 'settings', label: 'Settings' },
]

const fmt = (d) => (d ? new Date(d).toLocaleString() : '-')

function initialTab() {
  const h = window.location.hash.replace('#', '')
  return TABS.some((t) => t.key === h) ? h : 'overview'
}

export default function ApiDetail() {
  const { id } = useParams()
  const [api, setApi] = useState(null)
  const [history, setHistory] = useState([])
  const [hours, setHours] = useState(1)
  const [tab, setTab] = useState(initialTab)
  // "Check now" button
  const [checking, setChecking] = useState(false)
  const [checkMsg, setCheckMsg] = useState(null) // { kind: 'ok' | 'err' | 'warn', text }
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [tick, setTick] = useState(0) // bump to reload the history right away
  const backTo = localStorage.getItem('role') === 'admin' ? '/admin' : '/'

  // alerts
  const [rules, setRules] = useState([])
  const [incidents, setIncidents] = useState([])
  const [form, setForm] = useState({
    rule_type: 'down', consecutive: 3, threshold_ms: 1000, email_enabled: true,
  })
  const [alertError, setAlertError] = useState('')

  function selectTab(key) {
    setTab(key)
    window.history.replaceState(null, '', `#${key}`)
  }

  useEffect(() => {
    apiFetch(`/apis/${id}`).then((r) => r.json()).then(setApi)
  }, [id])

  useEffect(() => {
    let alive = true
    const load = () =>
      apiFetch(`/apis/${id}/history?hours=${hours}`)
        .then((r) => r.json())
        .then((d) => alive && Array.isArray(d) && setHistory(d))
    load()
    const t = setInterval(load, 10000)
    return () => { alive = false; clearInterval(t) }
  }, [id, hours, tick])

  // tick the clock once a second while the button is cooling down
  const cooling = cooldownUntil > now
  useEffect(() => {
    if (!cooling) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [cooling])

  const loadRules = () =>
    getRules(id).then(setRules).catch((e) => setAlertError(e.message))
  const loadIncidents = () =>
    getIncidents(id).then(setIncidents).catch(() => {})

  useEffect(() => {
    loadRules()
    loadIncidents()
    const t = setInterval(loadIncidents, 10000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  async function onCheckNow() {
    setChecking(true)
    setCheckMsg(null)
    try {
      const r = await checkNow(id)
      setCheckMsg(r.success
        ? { kind: 'ok', text: `Up, HTTP ${r.status_code}, ${Math.round(r.response_time_ms)}ms` }
        : { kind: 'err', text: `Down: ${r.error_message || 'check failed'}` })
      setCooldownUntil(Date.now() + (r.next_check_in || 10) * 1000)
      setNow(Date.now())
      setTick((n) => n + 1)
      loadIncidents()
    } catch (e) {
      setCheckMsg({ kind: 'warn', text: e.message })
      if (e.retryAfter) {
        setCooldownUntil(Date.now() + e.retryAfter * 1000)
        setNow(Date.now())
      }
    } finally {
      setChecking(false)
    }
  }

  const onAdd = async (e) => {
    e.preventDefault()
    setAlertError('')
    try {
      await createRule({
        api_id: Number(id),
        rule_type: form.rule_type,
        consecutive: Number(form.consecutive),
        threshold_ms: form.rule_type === 'slow' ? Number(form.threshold_ms) : null,
        email_enabled: form.email_enabled,
      })
      loadRules()
    } catch (err) {
      setAlertError(err.message)
    }
  }

  const onToggle = async (ruleId) => {
    try { await toggleRule(ruleId); loadRules() } catch (e) { setAlertError(e.message) }
  }

  const onDelete = async (ruleId) => {
    if (!window.confirm('Delete this rule?')) return
    try { await deleteRule(ruleId); loadRules() } catch (e) { setAlertError(e.message) }
  }

  const data = history.map((h) => ({
    ...h,
    t: new Date(h.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }))
  const recent = [...history].reverse().slice(0, 15)
  const openIncidents = incidents.filter((i) => i.status === 'open').length
  const waitSec = Math.max(0, Math.ceil((cooldownUntil - now) / 1000))
  const ssl = sslInfo(api)
  const checkLabel = checking ? 'Checking...' : waitSec > 0 && waitSec <= 60 ? `Wait ${waitSec}s` : 'Check now'

  // header status pill: paused, or based on the latest check
  const last = history[history.length - 1]
  const status = !api ? null
    : !api.is_active ? { label: 'Paused', pill: 'pill-paused' }
    : !last ? { label: 'No data', pill: 'pill-paused' }
    : last.success ? { label: 'Up', pill: 'pill-ok' }
    : { label: 'Down', pill: 'pill-err' }

  return (
    <div className="flex flex-col gap-6">
      {/* header + tabs */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium">
            <Link to={backTo} className="text-brand-indigo hover:underline">
              {backTo === '/admin' ? 'Admin' : 'Dashboard'}
            </Link>
            <span className="muted">/</span>
            <span className="muted">{api?.name}</span>
          </div>
          <div className="flex items-center gap-3 mt-1">
            <h1 className="text-3xl font-bold tracking-tight">{api?.name}</h1>
            {status && <span className={`pill ${status.pill}`}>{status.label}</span>}
          </div>
          {api && (
            <p className="mono text-xs muted break-all">
              {describeTarget(api)}{isHeartbeat(api) ? '' : ` · Interval: ${api.interval_seconds}s`}
            </p>
          )}
          {api && (
            <div className="flex flex-wrap items-center gap-3 mt-3">
              {api.is_active && !isHeartbeat(api) && (
              <button onClick={onCheckNow} disabled={checking || waitSec > 0} className="btn-sm"
                style={checking || waitSec > 0 ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                title="Run one check right now">
                <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: 'middle' }}>refresh</span>
                {' '}{checkLabel}
              </button>
              )}
              {ssl && <span className={`pill ${ssl.pill}`} title={ssl.title}>{ssl.label}</span>}
              {checkMsg && (
                <span className={`pill ${checkMsg.kind === 'ok' ? 'pill-ok' : checkMsg.kind === 'err' ? 'pill-err' : 'pill-warn'}`}>
                  {checkMsg.text}
                </span>
              )}
            </div>
          )}
        </div>

        <div role="tablist" className="seg self-start md:self-auto" style={{ background: 'var(--surface)' }}>
          {TABS.filter((t) => !(t.key === 'insights' && api && isHeartbeat(api))).map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => selectTab(t.key)}
              className={`seg-btn ${tab === t.key ? 'active' : ''}`}
              style={{ padding: '6px 16px' }}
            >
              {t.label}
              {t.key === 'alerts' && openIncidents > 0 && (
                <span className="ml-2 pill pill-err" style={{ padding: '0 6px' }}>{openIncidents}</span>
              )}
            </button>
          ))}
        </div>
      </section>

      {/* OVERVIEW */}
      {tab === 'overview' && (
        <>
          {api && isHeartbeat(api) && <HeartbeatPanel key={api.id} api={api} onChanged={setApi} />}
          <article className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
            <header className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Response time (ms)</h2>
              <div className="inline-flex gap-1">
                {RANGES.map((r) => (
                  <button key={r.label} onClick={() => setHours(r.hours)}
                    className={`chip ${hours === r.hours ? 'active' : ''}`}>{r.label}</button>
                ))}
              </div>
            </header>
            <div className="inset" style={{ height: 320 }}>
              <ResponsiveContainer>
                <LineChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="t" minTickGap={30} />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="response_time_ms" stroke="#4f46e5" strokeWidth={2.5} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </article>

          <article className="card card-teal overflow-hidden" style={{ padding: 0 }}>
            <div className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
              <h2 className="font-semibold">Recent checks</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>Timestamp</th><th>Status</th><th>HTTP</th><th>Latency</th><th>Result</th></tr>
                </thead>
                <tbody>
                  {recent.map((h, i) => (
                    <tr key={i}>
                      <td className="mono text-xs muted">{new Date(h.time).toLocaleTimeString()}</td>
                      <td>
                        <span className={`pill ${h.success ? 'pill-ok' : 'pill-err'}`}>{h.success ? 'Up' : 'Down'}</span>
                      </td>
                      <td className="mono text-xs">{h.status_code ?? '-'}</td>
                      <td className="mono text-xs" style={h.success ? undefined : { color: 'var(--err-fg)' }}>
                        {h.response_time_ms != null ? `${Math.round(h.response_time_ms)}ms` : '-'}
                      </td>
                      <td className="text-xs" style={{ color: h.success ? 'var(--ok-fg)' : 'var(--err-fg)' }}>
                        {h.success ? 'OK' : h.error_message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}

      {/* INSIGHTS */}
      {tab === 'insights' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <RiskPanel apiId={id} />
            <ForecastPanel apiId={id} />
          </div>
          <PerformanceAnalysis apiId={id} />
        </>
      )}

      {/* SLA */}
      {tab === 'sla' && <SlaPanel apiId={id} />}

      {/* SETTINGS */}
      {tab === 'settings' && api && ['tcp', 'dns'].includes(api.check_type) && <NetworkSettings key={api.id} api={api} />}
      {tab === 'settings' && api && !isHeartbeat(api) && !['tcp', 'dns'].includes(api.check_type) && <ApiOptionsPanel key={api.id} api={api} onSaved={setApi} />}
      {tab === 'settings' && api && isHeartbeat(api) && (
        <article className="card card-indigo" style={{ padding: 24 }}>
          <p className="text-sm muted">URL checks, expected status codes and keywords do not apply to a heartbeat monitor. Change the timing and the ping URL in the Heartbeat box on the Overview tab.</p>
        </article>
      )}

      {/* ALERTS */}
      {tab === 'alerts' && (
        <>
          <article className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
            <h2 className="font-semibold">Alert rules</h2>

            {alertError && (
              <p className="text-sm rounded-lg px-3 py-2" style={{ background: 'var(--err-bg)', color: 'var(--err-fg)' }}>
                {alertError}
              </p>
            )}

            <form onSubmit={onAdd} className="flex flex-wrap items-end gap-4">
              <label className="flex flex-col gap-1">
                <span className="label">Type</span>
                <select className="field" value={form.rule_type}
                  onChange={(e) => setForm({ ...form, rule_type: e.target.value })}>
                  <option value="down">Down (failures)</option>
                  <option value="slow">Slow (response time)</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="label">Consecutive checks</span>
                <input type="number" min="1" max="20" required className="field" style={{ width: 110 }}
                  value={form.consecutive}
                  onChange={(e) => setForm({ ...form, consecutive: e.target.value })} />
              </label>

              {form.rule_type === 'slow' && (
                <label className="flex flex-col gap-1">
                  <span className="label">Threshold (ms)</span>
                  <input type="number" min="1" required className="field" style={{ width: 130 }}
                    value={form.threshold_ms}
                    onChange={(e) => setForm({ ...form, threshold_ms: e.target.value })} />
                </label>
              )}

              <label className="flex items-center gap-2 text-sm pb-2">
                <input type="checkbox" checked={form.email_enabled}
                  onChange={(e) => setForm({ ...form, email_enabled: e.target.checked })} />
                Email alert
              </label>

              <button className="btn-primary">Add rule</button>
            </form>

            {rules.length === 0 ? (
              <p className="text-sm muted">No rules yet. Add one above.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Rule</th><th>Email</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {rules.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {r.rule_type === 'down'
                            ? `Down: ${r.consecutive} failures in a row`
                            : `Slow: > ${r.threshold_ms} ms, ${r.consecutive} checks in a row`}
                        </td>
                        <td>{r.email_enabled ? 'On' : 'Off'}</td>
                        <td>
                          <button onClick={() => onToggle(r.id)}
                            className={`pill ${r.is_active ? 'pill-ok' : 'pill-paused'}`}>
                            {r.is_active ? 'Active' : 'Paused'}
                          </button>
                        </td>
                        <td className="text-right">
                          <button onClick={() => onDelete(r.id)} className="text-sm hover:underline"
                            style={{ color: 'var(--err-fg)' }}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>

          <article className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
            <h2 className="font-semibold">Incident history</h2>
            {incidents.length === 0 ? (
              <p className="text-sm muted">No incidents. All good. 👍</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Status</th><th>Reason</th><th>Started</th><th>Resolved</th><th>Duration</th><th>Acknowledged</th></tr></thead>
                  <tbody>
                    {incidents.map((i) => (
                      <tr key={i.id}>
                        <td>
                          <span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span>
                        </td>
                        <td>{i.reason}</td>
                        <td className="mono text-xs">{fmt(i.started_at)}</td>
                        <td className="mono text-xs">{fmt(i.resolved_at)}</td>
                        <td className="mono text-xs">{fmtDuration(i.duration_seconds)}{i.status === 'open' ? ' (ongoing)' : ''}</td>
                        <td className="text-xs">{i.acknowledged_at ? <span className="pill pill-info">Acknowledged</span> : <span className="muted">-</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </>
      )}
    </div>
  )
}
