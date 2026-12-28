import { useEffect, useState } from 'react'
import { describeTarget } from '../lib/target'
import { Link, useParams } from 'react-router-dom'
import Modal from '../components/Modal'
import { getAdminUserDetail, setUserStatus, setUserQuota, getAdminUser2fa, resetAdminUser2fa } from '../lib/api'

const fmt = (d) => (d ? new Date(d).toLocaleString() : '-')
const uptimeColor = (u) =>
  u == null ? undefined : u < 90 ? 'var(--err-fg)' : u < 99 ? 'var(--warn-fg)' : 'var(--ok-fg)'

function Metric({ label, value, note, accent, color }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold" style={color ? { color } : undefined}>{value ?? '-'}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function AdminUserDetail() {
  const { id } = useParams()
  const me = localStorage.getItem('email')
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)
  const [quotaOpen, setQuotaOpen] = useState(false)
  const [quotaVal, setQuotaVal] = useState('')
  const [twoFa, setTwoFa] = useState(false)          // does this user have 2FA on?
  const [resetOpen, setResetOpen] = useState(false)
  const [notice, setNotice] = useState(null)

  const load = () =>
    getAdminUserDetail(id).then((x) => (setD(x), setError(null))).catch((e) => setError(e.message))
  useEffect(() => { load() }, [id])
  useEffect(() => { getAdminUser2fa(id).then((r) => setTwoFa(!!r.enabled)).catch(() => setTwoFa(false)) }, [id])

  async function resetTwoFa() {
    setError(null)
    setNotice(null)
    try {
      await resetAdminUser2fa(d.user.id)
      setResetOpen(false)
      setTwoFa(false)
      setNotice('Two-factor login was reset. The user was logged out everywhere and got an email.')
    } catch (err) { setResetOpen(false); setError(err.message) }
  }

  async function toggleStatus() {
    setError(null)
    try { await setUserStatus(d.user.id, !d.user.is_active); await load() } catch (e) { setError(e.message) }
  }

  async function saveQuota(e) {
    e.preventDefault()
    setError(null)
    try { await setUserQuota(d.user.id, Number(quotaVal)); setQuotaOpen(false); await load() } catch (err) { setError(err.message) }
  }

  if (error && !d) {
    return (
      <>
        <Link to="/admin/users" className="text-xs font-medium text-brand-indigo hover:underline">← Users</Link>
        <p style={{ color: 'var(--err-fg)' }}>{error}</p>
      </>
    )
  }
  if (!d) return <p className="muted">Loading user...</p>

  const u = d.user
  const isAdmin = u.role === 'admin'
  const isMe = u.email === me
  const pct = isAdmin || !u.api_quota ? 0 : Math.min(100, Math.round((u.api_count / u.api_quota) * 100))

  return (
    <>
      <div>
        <Link to="/admin/users" className="text-xs font-medium text-brand-indigo hover:underline">← Users</Link>
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mt-1">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">{u.email}</h1>
              <span className={`pill ${isAdmin ? 'pill-info' : 'pill-paused'} capitalize`}>{u.role}</span>
              <span className={`pill ${u.is_active ? 'pill-ok' : 'pill-warn'}`}>{u.is_active ? 'Active' : 'Suspended'}</span>
            </div>
            <p className="text-[13px] muted">
              Joined {u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'} · Last sign-in {fmt(u.last_login)}
            </p>
          </div>
          {!isAdmin && !isMe && (
            <div className="flex gap-2">
              <button className="btn-sm btn-sm-primary" onClick={() => { setQuotaVal(String(u.api_quota)); setQuotaOpen(true) }}>Edit quota</button>
              {twoFa && <button className="btn-sm" onClick={() => setResetOpen(true)}>Reset 2FA</button>}
              <button className="btn-sm btn-sm-warn" onClick={toggleStatus}>{u.is_active ? 'Suspend' : 'Reactivate'}</button>
            </div>
          )}
        </div>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {notice && <p style={{ color: 'var(--ok-fg)' }}>{notice}</p>}

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <article className="card card-indigo flex flex-col gap-2">
          <span className="text-xs font-medium muted">API quota</span>
          <span className="mono text-2xl font-semibold">{u.api_count} / {isAdmin ? '∞' : u.api_quota}</span>
          {!isAdmin && (
            <div className="h-1.5 rounded-full" style={{ background: 'var(--surface-elevated)' }}>
              <div className="h-1.5 rounded-full" style={{ width: `${pct}%`, background: pct >= 100 ? '#dc2626' : '#4f46e5' }} />
            </div>
          )}
        </article>
        <Metric label="Checks (24h)" value={d.summary.checks_24h.toLocaleString()} accent="pink" note="Across their APIs" />
        <Metric label="Uptime (24h)" value={d.summary.uptime_24h != null ? `${d.summary.uptime_24h}%` : null}
          accent="teal" color={uptimeColor(d.summary.uptime_24h)} note="Their APIs combined" />
        <Metric label="Open incidents" value={d.summary.open_incidents} accent="amber"
          color={d.summary.open_incidents ? 'var(--err-fg)' : undefined} note="Needs attention" />
      </section>

      <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
        <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">APIs ({d.apis.length})</h2>
        </header>
        {d.apis.length === 0 ? (
          <p className="p-4 text-sm muted">This user has not added any APIs.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>API</th><th>Status</th><th>Interval</th><th>Checks 24h</th><th>Uptime 24h</th><th>Avg 24h</th><th>Open incidents</th></tr></thead>
              <tbody>
                {d.apis.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link to={`/apis/${a.id}`} className="font-medium text-brand-indigo hover:underline">{a.name}</Link>
                      <p className="mono text-xs muted break-all">{describeTarget(a)}</p>
                    </td>
                    <td><span className={`pill ${a.is_active ? 'pill-ok' : 'pill-paused'}`}>{a.is_active ? 'Active' : 'Paused'}</span></td>
                    <td className="mono text-xs">{a.interval_seconds}s</td>
                    <td className="mono text-xs">{a.checks_24h.toLocaleString()}</td>
                    <td className="mono text-xs" style={{ color: uptimeColor(a.uptime_24h) }}>{a.uptime_24h != null ? `${a.uptime_24h}%` : '-'}</td>
                    <td className="mono text-xs">{a.avg_ms_24h != null ? `${Math.round(a.avg_ms_24h)}ms` : '-'}</td>
                    <td className="mono text-xs" style={a.open_incidents ? { color: 'var(--err-fg)' } : undefined}>{a.open_incidents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <article className="card card-pink overflow-hidden" style={{ padding: 0 }}>
          <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
            <h2 className="font-semibold">Recent incidents</h2>
          </header>
          {d.incidents.length === 0 ? (
            <p className="p-4 text-sm muted">No incidents. 👍</p>
          ) : (
            <table className="tbl">
              <thead><tr><th>Incident</th><th>Started</th><th>Status</th></tr></thead>
              <tbody>
                {d.incidents.slice(0, 10).map((i) => (
                  <tr key={i.id}>
                    <td>
                      <p className="text-sm">{i.reason}</p>
                      <p className="text-xs muted">{i.api_name}</p>
                    </td>
                    <td className="mono text-xs">{fmt(i.started_at)}</td>
                    <td><span className={`pill ${i.status === 'open' ? 'pill-err' : 'pill-ok'}`}>{i.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>

        <article className="card card-amber overflow-hidden" style={{ padding: 0 }}>
          <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
            <h2 className="font-semibold">Recent activity</h2>
          </header>
          {d.activity.length === 0 ? (
            <p className="p-4 text-sm muted">No activity recorded yet.</p>
          ) : (
            <table className="tbl">
              <thead><tr><th>Time</th><th>Action</th><th>Result</th></tr></thead>
              <tbody>
                {d.activity.map((r) => (
                  <tr key={r.id}>
                    <td className="mono text-xs muted whitespace-nowrap">{fmt(r.time)}</td>
                    <td>
                      <span className="pill pill-info mono">{r.action}</span>
                      <p className="text-xs muted mt-0.5">{r.actor === u.email ? 'by user' : `by ${r.actor}`}{r.target ? ` · ${r.target}` : ''}</p>
                    </td>
                    <td><span className={`pill ${r.result === 'Success' ? 'pill-ok' : 'pill-err'}`}>{r.result}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>
      </section>

      {resetOpen && (
        <Modal title="Reset two-factor login?" onClose={() => setResetOpen(false)}>
          <p className="text-sm">
            This turns off two-factor login for <b>{u.email}</b>, logs them out on every device and emails them.
            Until they turn it on again, they can log in with the password only. Do this only after you have
            checked that the person really is the account owner.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setResetOpen(false)}>Cancel</button>
            <button type="button" className="btn-primary" onClick={resetTwoFa}>Reset 2FA</button>
          </div>
        </Modal>
      )}

      {quotaOpen && (
        <Modal title="Edit API quota" onClose={() => setQuotaOpen(false)}>
          <form onSubmit={saveQuota} className="flex flex-col gap-4">
            <p className="text-sm muted">{u.email} currently uses {u.api_count} of {u.api_quota} APIs.</p>
            <label className="flex flex-col gap-1.5">
              <span className="label">Maximum APIs (0 - 100)</span>
              <input type="number" min="0" max="100" required className="field" value={quotaVal}
                onChange={(e) => setQuotaVal(e.target.value)} />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setQuotaOpen(false)}>Cancel</button>
              <button className="btn-primary">Save quota</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
