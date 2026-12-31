import { useState } from 'react'
import HeaderRows from './HeaderRows'
import AssertionRules, { ruleRows } from './AssertionRules'
import { updateApiOptions, testApiOptions, checkSsl, getApiOne, prettyError } from '../lib/api'
import { sslInfo } from '../lib/ssl'

const TARGETS = [99, 99.5, 99.9, 99.95, 99.99]
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']

const fromApi = (a) => ({
  sla_target: String(a.sla_target ?? 99.9),
  expected_status: a.expected_status ?? '',
  keyword: a.keyword ?? '',
  assertions: ruleRows(a.assertions),
  timeout_seconds: a.timeout_seconds ?? '',
})

// Check settings. Blank fields clear the option (back to the default).
function checkPayload(f) {
  const status = String(f.expected_status).trim()
  const timeout = String(f.timeout_seconds).trim()
  if (status !== '' && !(Number.isInteger(+status) && +status >= 100 && +status <= 599)) {
    return { error: 'Expected status must be a number from 100 to 599, or empty.' }
  }
  if (timeout !== '' && !(Number.isInteger(+timeout) && +timeout >= 1 && +timeout <= 30)) {
    return { error: 'Timeout must be a whole number from 1 to 30 seconds, or empty.' }
  }
  if (f.keyword.length > 200) return { error: 'Keyword must be at most 200 characters.' }
  const rules = f.assertions.filter((r) => r.path.trim() || r.value.trim())
  if (rules.some((r) => !r.path.trim().startsWith('$'))) return { error: 'Every JSON rule needs a path that starts with $.' }
  return {
    payload: {
      assertions: rules.map((r) => ({ path: r.path.trim(), op: r.op, value: r.op === 'exists' ? null : r.value })),
      expected_status: status === '' ? null : Number(status),
      keyword: f.keyword.trim() || null,
      timeout_seconds: timeout === '' ? null : Number(timeout),
    },
  }
}

// Request settings. Only what changed is sent, so secret values never travel back and forth.
function requestPayload(api, r) {
  const p = {}
  if (r.method !== api.method) p.method = r.method
  if (r.bodyMode === 'set') p.request_body = r.bodyText
  if (r.bodyMode === 'clear') p.request_body = null
  const set = {}
  for (const row of r.rows) {
    const n = row.name.trim()
    if (!n && !row.value.trim()) continue
    if (!n) return { error: 'Every header needs a name.' }
    set[n] = row.value
  }
  if (Object.keys(set).length) p.headers_set = set
  if (r.removed.length) p.headers_remove = r.removed
  return { payload: p }
}

export default function ApiOptionsPanel({ api, onSaved }) {
  const [form, setForm] = useState(() => fromApi(api))
  const [req, setReq] = useState({ method: api.method, bodyMode: 'keep', bodyText: '', rows: [], removed: [] })
  const [sslOn, setSslOn] = useState(api.ssl_monitor !== false)
  const [groupName, setGroupName] = useState(api.group_name ?? '')
  const [msg, setMsg] = useState(null)        // { kind: 'ok' | 'err' | 'warn', text }
  const [testMsg, setTestMsg] = useState(null)
  const [sslMsg, setSslMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [sslBusy, setSslBusy] = useState(false)

  const targets = TARGETS.includes(Number(form.sla_target))
    ? TARGETS
    : [...TARGETS, Number(form.sla_target)].sort((a, b) => a - b)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const noBody = ['GET', 'HEAD'].includes(req.method)
  const isHttps = /^https:\/\//i.test(api.url || '')
  const ssl = sslInfo(api)
  const color = (k) => (k === 'ok' ? 'var(--ok-fg)' : k === 'warn' ? 'var(--warn-fg)' : 'var(--err-fg)')

  function build() {
    const c = checkPayload(form)
    if (c.error) return { error: c.error }
    const r = requestPayload(api, req)
    if (r.error) return { error: r.error }
    return { check: c.payload, request: r.payload }
  }

  async function onTest() {
    setTestMsg(null)
    const b = build()
    if (b.error) return setTestMsg({ kind: 'err', text: b.error })
    setTesting(true)
    try {
      const r = await testApiOptions(api.id, { ...b.check, ...b.request })
      setTestMsg(r.success
        ? { kind: 'ok', text: `Would be Up (HTTP ${r.status_code}, ${Math.round(r.response_time_ms)}ms)` }
        : { kind: 'err', text: `Would be marked Down: ${r.error_message || 'check failed'}` })
    } catch (e) {
      setTestMsg({ kind: e.retryAfter ? 'warn' : 'err', text: prettyError(e) })
    } finally {
      setTesting(false)
    }
  }

  async function onSave(e) {
    e.preventDefault()
    setMsg(null)
    const b = build()
    if (b.error) return setMsg({ kind: 'err', text: b.error })
    setBusy(true)
    try {
      const updated = await updateApiOptions(api.id, {
        ...b.check, ...b.request, sla_target: Number(form.sla_target), ssl_monitor: sslOn,
        group_name: groupName.trim() || null,
      })
      onSaved?.(updated)
      setReq({ method: updated.method, bodyMode: 'keep', bodyText: '', rows: [], removed: [] })
      setMsg({ kind: 'ok', text: 'Saved. New checks use these settings.' })
    } catch (err) {
      setMsg({ kind: 'err', text: prettyError(err) })
    } finally {
      setBusy(false)
    }
  }

  async function onSslNow() {
    setSslMsg(null)
    setSslBusy(true)
    try {
      const r = await checkSsl(api.id)
      onSaved?.(await getApiOne(api.id))
      setSslMsg(r.error
        ? { kind: 'err', text: r.error }
        : { kind: 'ok', text: `Certificate expires on ${new Date(r.expires_at).toLocaleDateString()} (${r.days_left} days).` })
    } catch (e) {
      setSslMsg({ kind: e.retryAfter ? 'warn' : 'err', text: prettyError(e) })
    } finally {
      setSslBusy(false)
    }
  }

  const keptNames = (api.header_names || []).filter((n) => !req.removed.includes(n))

  return (
    <form onSubmit={onSave} className="flex flex-col gap-6">
      <article className="card card-pink flex flex-col gap-3" style={{ padding: 24 }}>
        <header>
          <h2 className="font-semibold">Group</h2>
          <p className="text-xs muted">A label such as Production or Staging, to find APIs faster on the API page.</p>
        </header>
        <input className="field" style={{ maxWidth: 260 }} maxLength={40} placeholder="e.g. Production"
          aria-label="Group" value={groupName} onChange={(e) => setGroupName(e.target.value)} />
      </article>

      <article className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
        <header>
          <h2 className="font-semibold">Request</h2>
          <p className="text-xs muted">
            What we send when we check this API. Header values and the body are stored encrypted and are
            never shown again, only the header names are.
          </p>
        </header>

        <label className="flex flex-col gap-1" style={{ maxWidth: 200 }}>
          <span className="label">Method</span>
          <select className="field" value={req.method} onChange={(e) => setReq({ ...req, method: e.target.value })}>
            {METHODS.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>

        <div className="flex flex-col gap-2">
          <span className="label">Headers</span>
          {keptNames.length === 0 && req.removed.length === 0 && <p className="text-xs muted">No headers saved.</p>}
          <div className="flex flex-wrap gap-2">
            {keptNames.map((n) => (
              <span key={n} className="pill pill-plain mono" style={{ gap: 8 }}>
                {n}
                <button type="button" className="underline" aria-label={`Remove header ${n}`}
                  onClick={() => setReq({ ...req, removed: [...req.removed, n] })}>remove</button>
              </span>
            ))}
            {req.removed.map((n) => (
              <span key={n} className="pill pill-paused mono" style={{ gap: 8, textDecoration: 'line-through' }}>
                {n}
                <button type="button" className="underline" style={{ textDecoration: 'none' }}
                  onClick={() => setReq({ ...req, removed: req.removed.filter((x) => x !== n) })}>undo</button>
              </span>
            ))}
          </div>
          <span className="text-xs muted">Add a header below. Using a name that is already saved replaces its value.</span>
          <HeaderRows rows={req.rows} onChange={(rows) => setReq({ ...req, rows })} />
        </div>

        <div className="flex flex-col gap-2">
          <span className="label">Request body</span>
          {noBody ? (
            <p className="text-xs muted">
              GET and HEAD requests have no body.{api.has_body ? ' The saved body is removed when you save.' : ''}
            </p>
          ) : (
            <>
              {api.has_body && req.bodyMode === 'keep' && (
                <div className="flex items-center gap-3">
                  <span className="text-sm">A body is saved (hidden).</span>
                  <button type="button" className="btn-sm" onClick={() => setReq({ ...req, bodyMode: 'set' })}>Replace</button>
                  <button type="button" className="btn-sm btn-sm-danger" onClick={() => setReq({ ...req, bodyMode: 'clear' })}>Remove</button>
                </div>
              )}
              {api.has_body && req.bodyMode === 'clear' && (
                <div className="flex items-center gap-3">
                  <span className="text-sm" style={{ color: 'var(--warn-fg)' }}>The saved body will be removed.</span>
                  <button type="button" className="btn-sm" onClick={() => setReq({ ...req, bodyMode: 'keep' })}>Undo</button>
                </div>
              )}
              {(!api.has_body || req.bodyMode === 'set') && (
                <textarea className="field mono" rows={4} maxLength={10000} placeholder='{"ping": true}'
                  value={req.bodyText}
                  onChange={(e) => setReq({ ...req, bodyMode: 'set', bodyText: e.target.value })} />
              )}
            </>
          )}
        </div>
      </article>

      <article className="card card-teal flex flex-col gap-4" style={{ padding: 24 }}>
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

        <AssertionRules rows={form.assertions} onChange={(assertions) => setForm({ ...form, assertions })} />

        <div className="banner banner-warn">
          <span className="material-symbols-outlined" style={{ fontSize: 20 }}>info</span>
          <p className="text-sm">
            Stricter rules can turn an API that looks Up today into Down. Press <b>Test these settings</b> first:
            it runs one check with everything on this page and saves nothing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-ghost" onClick={onTest} disabled={testing}>
            {testing ? 'Testing...' : 'Test these settings'}
          </button>
          {testMsg && <span className="text-sm" style={{ color: color(testMsg.kind) }}>{testMsg.text}</span>}
        </div>
      </article>

      <article className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
        <header>
          <h2 className="font-semibold">SSL certificate</h2>
          <p className="text-xs muted">
            We warn you 14, 7, 3 and 1 days before the HTTPS certificate expires, and when it has expired.
          </p>
        </header>
        {isHttps ? (
          <>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={sslOn} onChange={(e) => setSslOn(e.target.checked)} />
              <span className="text-sm">Watch the certificate of this API</span>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              {ssl && <span className={`pill ${ssl.pill}`} title={ssl.title}>{ssl.label}</span>}
              {!ssl && <span className="text-sm muted">{api.ssl_error || 'Not read yet. It happens within a few minutes.'}</span>}
              <button type="button" className="btn-sm" disabled={sslBusy} onClick={onSslNow}>
                {sslBusy ? 'Checking...' : 'Check certificate now'}
              </button>
              {sslMsg && <span className="text-sm" style={{ color: color(sslMsg.kind) }}>{sslMsg.text}</span>}
            </div>
          </>
        ) : (
          <p className="text-sm muted">This API uses plain HTTP, so there is no certificate to watch.</p>
        )}
      </article>

      <article className="card card-amber flex flex-col gap-4" style={{ padding: 24 }}>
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
