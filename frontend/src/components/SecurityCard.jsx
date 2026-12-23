import { useEffect, useState } from 'react'
import {
  get2fa, setup2fa, enable2fa, disable2fa, newRecoveryCodes, revokeAllSessions, setToken, prettyError,
} from '../lib/api'

const group = (s) => s.replace(/(.{4})/g, '$1 ').trim()

function RecoveryCodes({ codes, onDone }) {
  const text = `APIWatch recovery codes\nEach code works once.\n\n${codes.join('\n')}\n`
  function save() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'apiwatch-recovery-codes.txt'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="banner banner-warn">
        <span className="material-symbols-outlined" style={{ fontSize: 20 }}>key</span>
        <p className="text-sm">
          Save these recovery codes now. They are shown only once. Each one lets you log in once if you lose your phone.
        </p>
      </div>
      <ul className="inset grid grid-cols-2 gap-2 mono text-sm" style={{ padding: 12 }}>
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-sm" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>Copy</button>
        <button type="button" className="btn-sm" onClick={save}>Download</button>
        <button type="button" className="btn-primary" onClick={onDone}>I have saved them</button>
      </div>
    </div>
  )
}

export default function SecurityCard() {
  const [st, setSt] = useState(null)          // { enabled, recovery_left }
  const [mode, setMode] = useState('idle')    // idle | setup | codes | disable | renew
  const [setup, setSetup] = useState(null)    // { secret, otpauth_uri }
  const [codes, setCodes] = useState(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState(null)        // { kind: 'ok' | 'err', text }
  const [busy, setBusy] = useState(false)

  const refresh = () => get2fa().then(setSt).catch(() => setSt({ enabled: false, recovery_left: 0 }))
  useEffect(() => { refresh() }, [])

  const reset = () => { setMode('idle'); setCode(''); setPassword(''); setSetup(null) }

  async function run(fn) {
    setMsg(null)
    setBusy(true)
    try { return await fn() } catch (e) { setMsg({ kind: 'err', text: prettyError(e) }) } finally { setBusy(false) }
  }

  async function begin() {
    const r = await run(() => setup2fa())
    if (r) { setSetup(r); setMode('setup') }
  }
  async function enable(e) {
    e.preventDefault()
    const r = await run(() => enable2fa(code))
    if (r) { setToken(r.access_token); setCodes(r.recovery_codes); setMode('codes'); setCode(''); refresh() }
  }
  async function disable(e) {
    e.preventDefault()
    const r = await run(() => disable2fa(password, code))
    if (r) { setToken(r.access_token); reset(); refresh(); setMsg({ kind: 'ok', text: 'Two-factor login is off.' }) }
  }
  async function renew(e) {
    e.preventDefault()
    const r = await run(() => newRecoveryCodes(password, code))
    if (r) { setCodes(r.recovery_codes); setMode('codes'); setCode(''); setPassword(''); refresh() }
  }
  async function logoutEverywhere() {
    if (!window.confirm('Log out of every device? You stay logged in here.')) return
    const r = await run(() => revokeAllSessions())
    if (r) { setToken(r.access_token); setMsg({ kind: 'ok', text: 'Every other device was logged out.' }) }
  }

  if (!st) return null
  const color = msg?.kind === 'ok' ? 'var(--ok-fg)' : 'var(--err-fg)'

  return (
    <section className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
      <header className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Security</h2>
          <p className="text-xs muted mt-1">Protect your account with a second step at login.</p>
        </div>
        <span className={`pill ${st.enabled ? 'pill-ok' : 'pill-paused'}`}>{st.enabled ? '2FA on' : '2FA off'}</span>
      </header>

      {mode === 'idle' && !st.enabled && (
        <div className="flex flex-col gap-2 items-start">
          <p className="text-sm">
            Use an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or 1Password). After
            this, logging in needs your password and a 6-digit code.
          </p>
          <button className="btn-primary" disabled={busy} onClick={begin}>Turn on two-factor login</button>
        </div>
      )}

      {mode === 'setup' && setup && (
        <form onSubmit={enable} className="flex flex-col gap-3">
          {setup.qr_svg_uri && (
            <div className="flex flex-col items-start gap-2">
              <img src={setup.qr_svg_uri} alt="QR code for your authenticator app" width={180} height={180}
                style={{ background: '#fff', borderRadius: 8, border: '1px solid var(--outline-variant)' }} />
              <p className="text-xs muted">Scan this with your authenticator app. Cannot scan? Use the setup key below.</p>
            </div>
          )}
          <ol className="text-sm flex flex-col gap-2 list-decimal pl-5">
            <li>In your authenticator app choose <b>Add account</b>, then <b>{setup.qr_svg_uri ? 'Scan a QR code' : 'Enter a setup key'}</b>.</li>
            <li>
              {setup.qr_svg_uri ? 'Or type this key:' : 'Type this key:'} <span className="mono font-semibold break-all" data-testid="secret">{group(setup.secret)}</span>
              {' '}(<a href={setup.otpauth_uri} className="underline" style={{ color: 'var(--info-fg)' }}>open in app</a> on your phone)
            </li>
            <li>Enter the 6-digit code the app shows:</li>
          </ol>
          <input className="field mono" style={{ maxWidth: 200 }} inputMode="numeric" autoComplete="one-time-code"
            maxLength={7} required placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)}
            aria-label="Code from your app" />
          <div className="flex gap-2">
            <button className="btn-primary" disabled={busy}>Verify and turn on</button>
            <button type="button" className="btn-ghost" onClick={reset}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'codes' && codes && <RecoveryCodes codes={codes} onDone={() => { setCodes(null); reset() }} />}

      {mode === 'idle' && st.enabled && (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            You have <b>{st.recovery_left}</b> unused recovery code{st.recovery_left === 1 ? '' : 's'}.
            {st.recovery_left <= 2 && <span style={{ color: 'var(--warn-fg)' }}> Create new ones soon.</span>}
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-sm" onClick={() => { setMsg(null); setMode('renew') }}>New recovery codes</button>
            <button className="btn-sm btn-sm-danger" onClick={() => { setMsg(null); setMode('disable') }}>Turn off</button>
          </div>
        </div>
      )}

      {(mode === 'disable' || mode === 'renew') && (
        <form onSubmit={mode === 'disable' ? disable : renew} className="flex flex-col gap-3">
          <p className="text-sm">
            {mode === 'disable' ? 'To turn off two-factor login' : 'To create new recovery codes'}, confirm with your
            password and a code from your app (or a recovery code).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="label">Password</span>
              <input type="password" className="field" required autoComplete="current-password"
                value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">Code</span>
              <input className="field mono" required autoComplete="one-time-code" maxLength={20}
                value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
          </div>
          <div className="flex gap-2">
            <button className={mode === 'disable' ? 'btn-primary' : 'btn-primary'} disabled={busy}>
              {mode === 'disable' ? 'Turn off' : 'Create new codes'}
            </button>
            <button type="button" className="btn-ghost" onClick={reset}>Cancel</button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-3" style={{ borderTop: '1px solid var(--outline-variant)' }}>
        <button className="btn-sm" disabled={busy} onClick={logoutEverywhere}>Log out of all devices</button>
        <span className="text-xs muted">Use this if you lost a device or used a shared computer.</span>
      </div>

      {msg && <p className="text-sm" style={{ color }}>{msg.text}</p>}
    </section>
  )
}
