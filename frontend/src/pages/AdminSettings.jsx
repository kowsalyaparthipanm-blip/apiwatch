import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAdminSettings, saveAdminSettings, getLockedAccounts, unlockAccount } from '../lib/api'

const fmt = (d) => (d ? new Date(d).toLocaleString() : '-')

// Checkbox row with a title and a short explanation
function Toggle({ checked, onChange, title, hint }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="mt-1" style={{ accentColor: 'var(--primary, #4f46e5)', width: 16, height: 16 }} />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        {hint && <span className="block text-xs muted">{hint}</span>}
      </span>
    </label>
  )
}

// Number input that shows its allowed range
function NumberField({ label, value, onChange, limits, unit, disabled }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="label">{label}</label>
      <div className="flex items-center gap-2">
        <input type="number" className="field" style={{ maxWidth: 120 }} value={value} disabled={disabled}
          min={limits.min} max={limits.max} onChange={(e) => onChange(e.target.value)} />
        {unit && <span className="text-sm muted">{unit}</span>}
      </div>
      <span className="text-xs muted">Allowed: {limits.min} to {limits.max}</span>
    </div>
  )
}

export default function AdminSettings() {
  const [data, setData] = useState(null)       // last response from the server
  const [form, setForm] = useState(null)       // editable copy
  const [locked, setLocked] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  async function load() {
    try {
      const [d, l] = await Promise.all([getAdminSettings(), getLockedAccounts()])
      setData(d)
      setForm((f) => f ?? d.settings)   // never overwrite what the admin is typing
      setLocked(l)
      setError(null)
    } catch (e) { setError(e.message) }
  }

  useEffect(() => {
    load()
    const t = setInterval(() => {   // keep the live status and lock list fresh
      Promise.all([getAdminSettings(), getLockedAccounts()])
        .then(([d, l]) => { setData(d); setLocked(l) })
        .catch(() => {})
    }, 15000)
    return () => clearInterval(t)
  }, [])

  if (!form || !data) {
    return (
      <>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        {error ? <p style={{ color: 'var(--err-fg)' }}>{error}</p> : <p className="muted">Loading...</p>}
      </>
    )
  }

  const { limits, platform } = data
  const set = (key, value) => { setForm((f) => ({ ...f, [key]: value })); setNotice(null) }
  const dirty = JSON.stringify(form) !== JSON.stringify(data.settings)

  async function save() {
    setError(null)
    setNotice(null)
    // convert the number inputs back to numbers and check ranges before calling the server
    const payload = {}
    for (const [key, spec] of Object.entries(limits)) {
      if (spec.type === 'int') {
        const n = Number(form[key])
        if (form[key] === '' || !Number.isInteger(n) || n < spec.min || n > spec.max) {
          setError(`${key.replaceAll('_', ' ')} must be a whole number between ${spec.min} and ${spec.max}`)
          return
        }
        payload[key] = n
      } else {
        payload[key] = form[key]
      }
    }
    setBusy(true)
    try {
      const d = await saveAdminSettings(payload)
      setData(d)
      setForm(d.settings)
      setNotice('Settings saved.')
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  async function onUnlock(u) {
    setError(null)
    try { await unlockAccount(u.id); setNotice(`Unlocked ${u.email}.`); load() } catch (e) { setError(e.message) }
  }

  const active = platform.state === 'active'

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-[13px] muted">Platform alerting, login protection and defaults for new users.</p>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {notice && <p style={{ color: 'var(--ok-fg)' }}>{notice}</p>}
      {!platform.smtp_configured && (
        <p className="banner banner-warn">Email (SMTP) is not configured on the server, so alert emails are skipped.</p>
      )}

      <article className="card card-amber flex flex-col gap-4">
        <header className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">Maintenance mode</h2>
          <span className={`pill ${data.settings.maintenance_enabled ? 'pill-warn' : 'pill-ok'}`}>
            {data.settings.maintenance_enabled ? 'ON' : 'Off'}
          </span>
        </header>
        <p className="text-sm muted">
          While this is on, no API checks run, so no incidents are opened and no alert emails are sent.
          Every user sees a banner that monitoring is paused. Turn it on before you restart or upgrade the server.
        </p>
        <Toggle checked={form.maintenance_enabled} onChange={(v) => set('maintenance_enabled', v)}
          title="Pause monitoring (maintenance mode)" hint="Save changes to apply." />
      </article>

      <article className="card card-indigo flex flex-col gap-4">
        <header className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">Platform alert</h2>
          <span className={`pill ${active ? 'pill-err' : 'pill-ok'}`}>{active ? 'Alert active' : 'Normal'}</span>
        </header>
        <p className="text-sm muted">
          When many APIs fail at the same time it is usually one shared problem (network, DNS, cloud region).
          You get a single email instead of many separate ones.
        </p>
        <Toggle checked={form.platform_alert_enabled} onChange={(v) => set('platform_alert_enabled', v)}
          title="Send platform alert emails" hint="Goes to every active admin account." />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <NumberField label="Alert when this many APIs are down" unit="APIs"
            value={form.platform_alert_threshold} limits={limits.platform_alert_threshold}
            disabled={!form.platform_alert_enabled} onChange={(v) => set('platform_alert_threshold', v)} />
          <NumberField label="Reminder while still down" unit="minutes"
            value={form.platform_alert_cooldown_minutes} limits={limits.platform_alert_cooldown_minutes}
            disabled={!form.platform_alert_enabled} onChange={(v) => set('platform_alert_cooldown_minutes', v)} />
        </div>
        <div className="inset" style={{ padding: 12 }}>
          <p className="text-sm">
            Down right now: <span className="mono font-semibold">{platform.down_now}</span>
            {' '}(alert at {data.settings.platform_alert_threshold})
          </p>
          {platform.down_apis.length > 0 && (
            <ul className="text-xs mt-2 flex flex-col gap-1">
              {platform.down_apis.map((a) => (
                <li key={a.api_id}>
                  <Link to={`/apis/${a.api_id}`} className="text-brand-indigo hover:underline">{a.name}</Link>
                  <span className="muted"> - {a.owner ?? 'unknown'} - {a.error}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs muted mt-2">
            An API counts as down after 2 failed checks in a row. Recipients: {platform.recipients.join(', ') || 'none'}.
            {platform.last_sent && <> Last email: {fmt(platform.last_sent)}.</>}
          </p>
        </div>
      </article>

      <article className="card card-pink flex flex-col gap-4">
        <h2 className="font-semibold">Login protection</h2>
        <p className="text-sm muted">
          Too many wrong passwords lock the account for a while, even if the right password is tried next.
          A successful login or a password reset clears the lock.
        </p>
        <Toggle checked={form.lockout_enabled} onChange={(v) => set('lockout_enabled', v)}
          title="Lock accounts after repeated failed logins" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <NumberField label="Failed attempts allowed" unit="attempts"
            value={form.lockout_max_attempts} limits={limits.lockout_max_attempts}
            disabled={!form.lockout_enabled} onChange={(v) => set('lockout_max_attempts', v)} />
          <NumberField label="Counted within" unit="minutes"
            value={form.lockout_window_minutes} limits={limits.lockout_window_minutes}
            disabled={!form.lockout_enabled} onChange={(v) => set('lockout_window_minutes', v)} />
          <NumberField label="Lock lasts" unit="minutes"
            value={form.lockout_duration_minutes} limits={limits.lockout_duration_minutes}
            disabled={!form.lockout_enabled} onChange={(v) => set('lockout_duration_minutes', v)} />
        </div>
      </article>

      <article className="card card-indigo flex flex-col gap-4">
        <h2 className="font-semibold">Data retention</h2>
        <p className="text-sm muted">
          Old check results are deleted every night at 3 AM so the database stays small.
          Charts and reports only show data inside this period.
        </p>
        <Toggle checked={form.retention_enabled} onChange={(v) => set('retention_enabled', v)}
          title="Delete old check results automatically" />
        <NumberField label="Keep check results for" unit="days"
          value={form.retention_days} limits={limits.retention_days}
          disabled={!form.retention_enabled} onChange={(v) => set('retention_days', v)} />
      </article>

      <article className="card card-teal flex flex-col gap-4">
        <h2 className="font-semibold">Defaults for new users</h2>
        <NumberField label="API quota for new signups" unit="APIs"
          value={form.default_api_quota} limits={limits.default_api_quota}
          onChange={(v) => set('default_api_quota', v)} />
        <p className="text-xs muted">Only affects accounts created after you save. Existing users keep their quota (change it on the Users page).</p>
      </article>

      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={busy || !dirty}>
          {busy ? 'Saving...' : 'Save changes'}
        </button>
        <button className="btn-ghost" onClick={() => { setForm(data.settings); setError(null) }} disabled={busy || !dirty}>
          Discard
        </button>
        {dirty && <span className="text-xs muted">Unsaved changes</span>}
      </div>

      <article className="card card-amber overflow-hidden" style={{ padding: 0 }}>
        <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">Locked accounts ({locked.length})</h2>
        </header>
        {locked.length === 0 ? (
          <p className="p-4 text-sm muted">No accounts are locked.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>User</th><th>Role</th><th>Locked until</th><th className="text-right">Action</th></tr></thead>
              <tbody>
                {locked.map((u) => (
                  <tr key={u.id}>
                    <td className="font-medium">{u.email}</td>
                    <td><span className={`pill ${u.role === 'admin' ? 'pill-info' : 'pill-plain'}`}>{u.role}</span></td>
                    <td className="mono text-xs">{fmt(u.locked_until)}</td>
                    <td className="text-right">
                      <button className="btn-sm btn-sm-primary" onClick={() => onUnlock(u)}>Unlock</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </>
  )
}
