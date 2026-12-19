import { useState } from 'react'
import { updateApiOptions, testApiOptions } from '../lib/api'

const TARGETS = [99, 99.5, 99.9, 99.95, 99.99]

const fromApi = (a) => ({
  sla_target: String(a.sla_target ?? 99.9),
  expected_status: a.expected_status ?? '',
  keyword: a.keyword ?? '',
  timeout_seconds: a.timeout_seconds ?? '',
})

// Returns { ok, error, payload }. Blank fields clear the option (back to the default).
function toPayload(f) {
  const status = String(f.expected_status).trim()
  const timeout = String(f.timeout_seconds).trim()
  if (status !== '' && !(Number.isInteger(+status) && +status >= 100 && +status <= 599)) {
    return { error: 'Expected status must be a number from 100 to 599, or empty.' }
  }
  if (timeout !== '' && !(Number.isInteger(+timeout) && +timeout >= 1 && +timeout <= 30)) {
    return { error: 'Timeout must be a whole number from 1 to 30 seconds, or empty.' }
  }
  if (f.keyword.length > 200) return { error: 'Keyword must be at most 200 characters.' }
  return {
    payload: {
      sla_target: Number(f.sla_target),
      expected_status: status === '' ? null : Number(status),
      keyword: f.keyword.trim() || null,
      timeout_seconds: timeout === '' ? null : Number(timeout),
    },
  }
}

export default function ApiOptionsPanel({ api, onSaved }) {
  const [form, setForm] = useState(() => fromApi(api))
  const [msg, setMsg] = useState(null)        // { kind: 'ok' | 'err' | 'warn', text }
  const [testMsg, setTestMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)

  const targets = TARGETS.includes(Number(form.sla_target))
    ? TARGETS
    : [...TARGETS, Number(form.sla_target)].sort((a, b) => a - b)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function onTest() {
    setTestMsg(null)
    const { payload, error } = toPayload(form)
    if (error) return setTestMsg({ kind: 'err', text: error })
    setTesting(true)
    try {
      const { expected_status, keyword, timeout_seconds } = payload
      const r = await testApiOptions(api.id, { expected_status, keyword, timeout_seconds })
      setTestMsg(r.success
        ? { kind: 'ok', text: `Would be Up (HTTP ${r.status_code}, ${Math.round(r.response_time_ms)}ms)` }
        : { kind: 'err', text: `Would be marked Down: ${r.error_message || 'check failed'}` })
    } catch (e) {
      setTestMsg({ kind: 'warn', text: e.message })
    } finally {
      setTesting(false)
    }
  }

  async function onSave(e) {
    e.preventDefault()
    setMsg(null)
    const { payload, error } = toPayload(form)
    if (error) return setMsg({ kind: 'err', text: error })
    setBusy(true)
    try {
      const updated = await updateApiOptions(api.id, payload)
      onSaved?.(updated)
      setMsg({ kind: 'ok', text: 'Saved. New checks use these settings.' })
    } catch (err) {
      setMsg({ kind: 'err', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  const color = (k) => (k === 'ok' ? 'var(--ok-fg)' : k === 'warn' ? 'var(--warn-fg)' : 'var(--err-fg)')

  return (
    <form onSubmit={onSave} className="flex flex-col gap-6">
      <article className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
        <header>
          <h2 className="font-semibold">How a check is judged</h2>
          <p className="text-xs muted">
            Leave a field empty to keep the default: any 2xx or 3xx answer is Up, with a 10 second timeout.
          </p>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="flex flex-col gap-1">
            <span className="label">Expected status code</span>
            <input className="field mono" inputMode="numeric" placeholder="e.g. 200"
              value={form.expected_status} onChange={set('expected_status')} />
            <span className="text-xs muted">Only this exact code counts as Up.</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Response must contain</span>
            <input className="field" maxLength={200} placeholder='e.g. "status":"ok"'
              value={form.keyword} onChange={set('keyword')} />
            <span className="text-xs muted">Not case sensitive. Missing text marks it Down.</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Timeout (seconds)</span>
            <input className="field mono" inputMode="numeric" placeholder="10"
              value={form.timeout_seconds} onChange={set('timeout_seconds')} />
            <span className="text-xs muted">1 to 30. Slower answers count as Down.</span>
          </label>
        </div>

        <div className="banner banner-warn">
          <span className="material-symbols-outlined" style={{ fontSize: 20 }}>info</span>
          <p className="text-sm">
            Stricter rules can turn an API that looks Up today into Down. Press <b>Test these settings</b> first:
            it runs one check with the values above and saves nothing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-ghost" onClick={onTest} disabled={testing}>
            {testing ? 'Testing...' : 'Test these settings'}
          </button>
          {testMsg && <span className="text-sm" style={{ color: color(testMsg.kind) }}>{testMsg.text}</span>}
        </div>
      </article>

      <article className="card card-teal flex flex-col gap-4" style={{ padding: 24 }}>
        <header>
          <h2 className="font-semibold">SLA goal</h2>
          <p className="text-xs muted">The uptime you promise. Used by the SLA tab to track your error budget.</p>
        </header>
        <label className="flex flex-col gap-1" style={{ maxWidth: 240 }}>
          <span className="label">Uptime goal</span>
          <select className="field" value={form.sla_target} onChange={set('sla_target')}>
            {targets.map((t) => <option key={t} value={t}>{t}%</option>)}
          </select>
        </label>
      </article>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {msg && <span className="text-sm" style={{ color: color(msg.kind) }}>{msg.text}</span>}
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save settings'}</button>
      </div>
    </form>
  )
}
