import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getSuspicious } from '../lib/api'
import { timeAgo } from '../lib/format'

function Empty({ text }) {
  return <p className="text-sm muted">{text}</p>
}

export default function AdminSuspicious() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    const load = () => getSuspicious().then((d) => { setData(d); setError(null) }).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])

  if (!data) {
    return (
      <>
        <h1 className="text-2xl font-bold tracking-tight">Suspicious activity</h1>
        {error ? <p style={{ color: 'var(--err-fg)' }}>{error}</p> : <p className="muted">Loading...</p>}
      </>
    )
  }

  const r = data.rules
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Suspicious activity</h1>
          <p className="text-[13px] muted">
            Found automatically from the audit log, last {data.window_hours} hours.
          </p>
        </div>
        <span className={`pill ${data.total > 0 ? 'pill-warn' : 'pill-ok'}`} style={{ padding: '4px 12px' }}>
          {data.total > 0 ? `${data.total} thing${data.total > 1 ? 's' : ''} to review` : 'Nothing suspicious'}
        </span>
      </div>

      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}

      <article className="card card-pink flex flex-col gap-3">
        <h2 className="font-semibold">Repeated wrong passwords</h2>
        <p className="text-xs muted">An account with {r.failed_logins_min}+ failed logins, or one that got locked.</p>
        {data.failed_logins.length === 0 ? <Empty text="No accounts match." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Email</th><th>Failed attempts</th><th>Account</th><th>Last attempt</th></tr></thead>
              <tbody>
                {data.failed_logins.map((f) => (
                  <tr key={f.email}>
                    <td className="font-medium">{f.email}</td>
                    <td className="mono">{f.attempts}</td>
                    <td>
                      {!f.account_exists ? <span className="pill pill-paused">No such account</span>
                        : f.locked_now ? <span className="pill pill-err">Locked now</span>
                        : f.was_locked ? <span className="pill pill-warn">Was locked</span>
                        : <span className="pill pill-ok">Exists</span>}
                    </td>
                    <td className="text-xs muted">{timeAgo(f.last_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>

      <article className="card card-amber flex flex-col gap-3">
        <h2 className="font-semibold">Many signups from one IP</h2>
        <p className="text-xs muted">One IP address creating {r.signups_per_ip_min}+ accounts.</p>
        {data.signup_ips.length === 0 ? <Empty text="No IP matches." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>IP</th><th>Accounts</th><th>Emails</th><th>Last signup</th></tr></thead>
              <tbody>
                {data.signup_ips.map((s) => (
                  <tr key={s.ip}>
                    <td className="mono">{s.ip}</td>
                    <td className="mono">{s.count}</td>
                    <td className="text-xs">{s.emails.join(', ')}</td>
                    <td className="text-xs muted">{timeAgo(s.last_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>

      <article className="card card-indigo flex flex-col gap-3">
        <h2 className="font-semibold">One IP trying many accounts</h2>
        <p className="text-xs muted">
          One IP address failing to log in to {r.accounts_per_ip_min}+ different accounts. This looks like password guessing.
        </p>
        {data.spray_ips.length === 0 ? <Empty text="No IP matches." /> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>IP</th><th>Accounts tried</th><th>Attempts</th><th>Emails</th><th>Last attempt</th></tr></thead>
              <tbody>
                {data.spray_ips.map((s) => (
                  <tr key={s.ip}>
                    <td className="mono">{s.ip}</td>
                    <td className="mono">{s.accounts}</td>
                    <td className="mono">{s.attempts}</td>
                    <td className="text-xs">{s.emails.join(', ')}</td>
                    <td className="text-xs muted">{timeAgo(s.last_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>

      <p className="text-xs muted">
        Need more detail? Open the <Link to="/admin/audit" className="underline">Audit log</Link>.
        IPs are recorded from this update onward, so older events have no IP.
      </p>
    </>
  )
}
