import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Modal from '../components/Modal'
import BulkBar from '../components/BulkBar'
import { timeAgo } from '../lib/format'
import { getAdminUsers, setUserQuota, setUserStatus, setUserRole, deleteUser, bulkUsers, forceLogoutUser } from '../lib/api'

function StatusPill({ u }) {
  if (!u.is_active) return <span className="pill pill-paused">Suspended</span>
  if (u.role !== 'admin' && u.api_count >= u.api_quota) return <span className="pill pill-warn">Quota full</span>
  return <span className="pill pill-ok">Active</span>
}

export default function AdminUsers() {
  const me = localStorage.getItem('email')
  const [users, setUsers] = useState([])
  const [error, setError] = useState(null)
  const [quotaFor, setQuotaFor] = useState(null)
  const [quotaVal, setQuotaVal] = useState('')
  const [sel, setSel] = useState(new Set())
  const [notice, setNotice] = useState(null)
  const [inactive, setInactive] = useState(0)          // 0 = show everyone, else idle for N+ days
  const [now] = useState(() => Date.now())

  const load = () => getAdminUsers().then(setUsers).catch((e) => setError(e.message))
  useEffect(() => { load() }, [])

  async function run(fn) {
    setError(null)
    try { await fn(); await load() } catch (e) { setError(e.message) }
  }

  const suspend = (u) => run(() => setUserStatus(u.id, !u.is_active))
  const forceLogout = (u) => {
    if (!window.confirm(`Log ${u.email} out of every device? They will have to log in again.`)) return
    run(async () => { await forceLogoutUser(u.id); setNotice(`${u.email} was logged out everywhere.`) })
  }
  const toggleRole = (u) => run(() => setUserRole(u.id, u.role === 'admin' ? 'user' : 'admin'))
  const remove = (u) => {
    if (!window.confirm(`Delete ${u.email}, their ${u.api_count} APIs and all check data?`)) return
    run(() => deleteUser(u.id))
  }

  // idle time counts from the last login, or from the join date if the user never logged in
  const idleDays = (u) =>
    (now - new Date(u.last_login_at || u.created_at || now).getTime()) / 86400000
  const visible = inactive ? users.filter((u) => idleDays(u) >= inactive) : users
  const countIdle = (d) => users.filter((u) => idleDays(u) >= d).length

  // admins and yourself cannot be selected for bulk actions
  const selectable = visible.filter((u) => u.email !== me && u.role !== 'admin')
  const allSelected = selectable.length > 0 && selectable.every((u) => sel.has(u.id))

  function toggleOne(id) {
    const next = new Set(sel)
    next.has(id) ? next.delete(id) : next.add(id)
    setSel(next)
  }
  const toggleAll = () => setSel(allSelected ? new Set() : new Set(selectable.map((u) => u.id)))

  async function bulk(action) {
    if (action === 'delete' && !window.confirm(`Delete ${sel.size} user(s), all their APIs and check data?`)) return
    setError(null)
    setNotice(null)
    try {
      const r = await bulkUsers([...sel], action)
      setNotice(`${r.done} done${r.skipped.length ? `, ${r.skipped.length} skipped` : ''}.`)
      setSel(new Set())
      await load()
    } catch (e) { setError(e.message) }
  }

  async function saveQuota(e) {
    e.preventDefault()
    await run(() => setUserQuota(quotaFor.id, Number(quotaVal)))
    setQuotaFor(null)
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Users &amp; Quotas</h1>
        <p className="text-[13px] muted">Manage user roles, account status, and API endpoint quotas across the platform.</p>
      </div>
      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {notice && <p className="text-sm" style={{ color: 'var(--ok-fg)' }}>{notice}</p>}

      <div className="flex gap-2 flex-wrap items-center">
        {[{ d: 0, label: 'All users' }, { d: 7, label: 'Idle 7+ days' },
          { d: 30, label: 'Idle 30+ days' }, { d: 90, label: 'Idle 90+ days' }].map((f) => (
          <button key={f.d} className={`chip ${inactive === f.d ? 'active' : ''}`}
            onClick={() => { setInactive(f.d); setSel(new Set()) }}>
            {f.label}{f.d > 0 ? ` (${countIdle(f.d)})` : ''}
          </button>
        ))}
        <span className="text-xs muted">
          Idle = no login for that long. Users who never logged in are counted from their join date.
        </span>
      </div>

      <BulkBar
        count={sel.size}
        onClear={() => setSel(new Set())}
        actions={[
          { label: 'Suspend', tone: 'btn-sm-warn', onClick: () => bulk('suspend') },
          { label: 'Reactivate', tone: 'btn-sm-primary', onClick: () => bulk('reactivate') },
          { label: 'Delete', tone: 'btn-sm-danger', onClick: () => bulk('delete') },
        ]}
      />

      <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all users" />
                </th>
                <th>User</th><th>Role</th><th>Status</th><th>APIs / quota</th><th>Joined</th><th>Last login</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr><td colSpan={8} className="text-sm muted">No users match this filter.</td></tr>
              )}
              {visible.map((u) => {
                const isMe = u.email === me
                return (
                  <tr key={u.id}>
                    <td>
                      <input type="checkbox" checked={sel.has(u.id)} onChange={() => toggleOne(u.id)}
                        disabled={isMe || u.role === 'admin'} aria-label={`Select ${u.email}`} />
                    </td>
                    <td className="font-medium">
                      <Link to={`/admin/users/${u.id}`} className="text-brand-indigo hover:underline">{u.email}</Link>
                      {isMe && <span className="muted"> (you)</span>}
                    </td>
                    <td>
                      <span className={`pill ${u.role === 'admin' ? 'pill-info' : 'pill-paused'} capitalize`}>{u.role}</span>
                    </td>
                    <td><StatusPill u={u} /></td>
                    <td className="mono text-xs">{u.api_count} / {u.role === 'admin' ? '∞' : u.api_quota}</td>
                    <td className="text-xs muted">{u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'}</td>
                    <td className="text-xs" title={u.last_login_at ? new Date(u.last_login_at).toLocaleString() : ''}
                      style={idleDays(u) >= 30 ? { color: 'var(--warn-fg)' } : undefined}>
                      {u.last_login_at ? timeAgo(u.last_login_at) : 'Never'}
                    </td>
                    <td>
                      {isMe ? (
                        <span className="text-xs muted">Protected</span>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {u.role !== 'admin' && (
                            <button className="btn-sm btn-sm-primary"
                              onClick={() => { setQuotaFor(u); setQuotaVal(String(u.api_quota)) }}>Edit quota</button>
                          )}
                          {u.role !== 'admin' && (
                            <button className="btn-sm btn-sm-warn" onClick={() => suspend(u)}>
                              {u.is_active ? 'Suspend' : 'Reactivate'}
                            </button>
                          )}
                          <button className="btn-sm" onClick={() => toggleRole(u)}>
                            {u.role === 'admin' ? 'Make user' : 'Make admin'}
                          </button>
                          <button className="btn-sm" onClick={() => forceLogout(u)}>Log out everywhere</button>
                          <button className="btn-sm btn-sm-danger" onClick={() => remove(u)}>Delete</button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </article>

      {quotaFor && (
        <Modal title="Edit API quota" onClose={() => setQuotaFor(null)}>
          <form onSubmit={saveQuota} className="flex flex-col gap-4">
            <p className="text-sm muted">
              {quotaFor.email} currently uses {quotaFor.api_count} of {quotaFor.api_quota} APIs.
            </p>
            <label className="flex flex-col gap-1.5">
              <span className="label">Maximum APIs (0 - 100)</span>
              <input type="number" min="0" max="100" required className="field" value={quotaVal}
                onChange={(e) => setQuotaVal(e.target.value)} />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setQuotaFor(null)}>Cancel</button>
              <button className="btn-primary">Save quota</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
