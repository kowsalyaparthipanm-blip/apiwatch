import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from 'recharts'
import {
  apiFetch, getRules, createRule, toggleRule, deleteRule, getIncidents,
} from '../lib/api'
import PerformanceAnalysis from '../components/PerformanceAnalysis'
import RiskPanel from '../components/RiskPanel'
import ForecastPanel from '../components/ForecastPanel'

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
  }, [id, hours])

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

  return (
    <div>
      <Link to={backTo} className="text-blue-600 hover:underline">← Back</Link>
      <h1 className="text-3xl font-bold mt-2">{api?.name}</h1>
      <p className="text-gray-500 mb-4 break-all">{api?.url}</p>

      {/* ---------- TABS ---------- */}
      <div className="flex gap-1 border-b border-gray-300 mb-6">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => selectTab(t.key)}
            className={`px-4 py-2 text-sm -mb-px border-b-2 ${
              tab === t.key
                ? 'border-blue-600 text-blue-600 font-medium'
                : 'border-transparent text-gray-600 hover:text-gray-900'
            }`}
          >
            {t.label}
            {t.key === 'alerts' && openIncidents > 0 && (
              <span className="ml-2 text-xs bg-red-100 text-red-700 rounded-full px-2 py-0.5">
                {openIncidents}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ---------- OVERVIEW ---------- */}
      {tab === 'overview' && (
        <>
          <div className="bg-white rounded-xl shadow p-4 mb-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold">Response time (ms)</h2>
              <div className="flex gap-2">
                {RANGES.map((r) => (
                  <button
                    key={r.label}
                    onClick={() => setHours(r.hours)}
                    className={`px-3 py-1 rounded text-sm ${
                      hours === r.hours ? 'bg-blue-600 text-white' : 'bg-gray-200'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ width: '100%', height: 300 }}>
              <ResponsiveContainer>
                <LineChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="t" minTickGap={30} />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="response_time_ms" stroke="#7c3aed" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow p-4">
            <h2 className="font-semibold mb-3">Recent checks</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-500">
                  <th className="py-1">Time</th><th>Status</th><th>Time (ms)</th><th>Result</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((h, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-1">{new Date(h.time).toLocaleTimeString()}</td>
                    <td>{h.status_code ?? '-'}</td>
                    <td>{h.response_time_ms != null ? Math.round(h.response_time_ms) : '-'}</td>
                    <td className={h.success ? 'text-green-600' : 'text-red-600'}>
                      {h.success ? 'OK' : h.error_message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ---------- INSIGHTS ---------- */}
      {tab === 'insights' && (
        <>
          <RiskPanel apiId={id} />
          <ForecastPanel apiId={id} />
          <PerformanceAnalysis apiId={id} />
        </>
      )}

      {/* ---------- ALERTS ---------- */}
      {tab === 'alerts' && (
        <>
          <div className="bg-white rounded-xl shadow p-4 mb-6">
            <h2 className="font-semibold mb-3">Alert rules</h2>

            {alertError && (
              <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-600">{alertError}</p>
            )}

            <form onSubmit={onAdd} className="flex flex-wrap items-end gap-3 mb-4">
              <label className="text-sm">
                <span className="block text-gray-500 mb-1">Type</span>
                <select
                  className="border rounded px-2 py-1"
                  value={form.rule_type}
                  onChange={(e) => setForm({ ...form, rule_type: e.target.value })}
                >
                  <option value="down">Down (failures)</option>
                  <option value="slow">Slow (response time)</option>
                </select>
              </label>

              <label className="text-sm">
                <span className="block text-gray-500 mb-1">Consecutive checks</span>
                <input
                  type="number" min="1" max="20" required
                  className="border rounded px-2 py-1 w-24"
                  value={form.consecutive}
                  onChange={(e) => setForm({ ...form, consecutive: e.target.value })}
                />
              </label>

              {form.rule_type === 'slow' && (
                <label className="text-sm">
                  <span className="block text-gray-500 mb-1">Threshold (ms)</span>
                  <input
                    type="number" min="1" required
                    className="border rounded px-2 py-1 w-28"
                    value={form.threshold_ms}
                    onChange={(e) => setForm({ ...form, threshold_ms: e.target.value })}
                  />
                </label>
              )}

              <label className="text-sm flex items-center gap-2 pb-1">
                <input
                  type="checkbox"
                  checked={form.email_enabled}
                  onChange={(e) => setForm({ ...form, email_enabled: e.target.checked })}
                />
                Email alert
              </label>

              <button className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm">
                Add rule
              </button>
            </form>

            {rules.length === 0 ? (
              <p className="text-sm text-gray-500">No rules yet. Add one above.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500">
                    <th className="py-1">Rule</th><th>Email</th><th>Status</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="py-2">
                        {r.rule_type === 'down'
                          ? `Down: ${r.consecutive} failures in a row`
                          : `Slow: > ${r.threshold_ms} ms, ${r.consecutive} checks in a row`}
                      </td>
                      <td>{r.email_enabled ? 'On' : 'Off'}</td>
                      <td>
                        <button
                          onClick={() => onToggle(r.id)}
                          className={`px-2 py-0.5 rounded text-xs ${
                            r.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'
                          }`}
                        >
                          {r.is_active ? 'Active' : 'Paused'}
                        </button>
                      </td>
                      <td className="text-right">
                        <button
                          onClick={() => onDelete(r.id)}
                          className="text-red-600 hover:underline"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="bg-white rounded-xl shadow p-4">
            <h2 className="font-semibold mb-3">Incident history</h2>
            {incidents.length === 0 ? (
              <p className="text-sm text-gray-500">No incidents. All good. 👍</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500">
                    <th className="py-1">Status</th><th>Reason</th><th>Started</th><th>Resolved</th>
                  </tr>
                </thead>
                <tbody>
                  {incidents.map((i) => (
                    <tr key={i.id} className="border-t">
                      <td className="py-2">
                        <span
                          className={`px-2 py-0.5 rounded text-xs ${
                            i.status === 'open'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-green-100 text-green-700'
                          }`}
                        >
                          {i.status}
                        </span>
                      </td>
                      <td>{i.reason}</td>
                      <td>{fmt(i.started_at)}</td>
                      <td>{fmt(i.resolved_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  )
}