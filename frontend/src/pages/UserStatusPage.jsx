import { useEffect, useState } from 'react'
import { API_BASE, getStatusPage, updateStatusPage, rotateStatusPage, updateApiOptions } from '../lib/api'
import StatusBranding from '../components/StatusBranding'

export default function UserStatusPage() {
  const [page, setPage] = useState(null)   // { enabled, slug, title, apis: [...] }
  const [title, setTitle] = useState('')
  const [error, setError] = useState(null)
  const [note, setNote] = useState(null)
  const [busy, setBusy] = useState(false)

  const apply = (p) => { setPage(p); setTitle(p.title || '') }

  useEffect(() => {
    getStatusPage().then(apply).catch((e) => setError(e.message))
  }, [])

  async function run(fn, doneText) {
    setError(null)
    setNote(null)
    setBusy(true)
    try {
      await fn()
      if (doneText) setNote(doneText)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const toggleEnabled = () =>
    run(async () => apply(await updateStatusPage({ enabled: !page.enabled })))

  const saveTitle = (e) => {
    e.preventDefault()
    run(async () => apply(await updateStatusPage({ title })), 'Title saved.')
  }

  const rotate = () => {
    if (!window.confirm('Create a new link? The current link will stop working immediately.')) return
    run(async () => apply(await rotateStatusPage()), 'New link created. Share this one from now on.')
  }

  const toggleApi = (a) =>
    run(async () => {
      await updateApiOptions(a.id, { is_public: !a.is_public })
      apply(await getStatusPage())
    })

  const link = page?.slug ? `${window.location.origin}/status/${page.slug}` : ''

  async function copyText(text, what) {
    try {
      await navigator.clipboard.writeText(text)
      setNote(`${what} copied.`)
    } catch {
      setNote('Could not copy automatically. Select the text and copy it.')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setNote('Link copied.')
    } catch {
      setNote('Could not copy automatically. Select the link and copy it.')
    }
  }

  if (!page) {
    return error
      ? <p style={{ color: 'var(--err-fg)' }}>Error: {error}</p>
      : <p className="muted">Loading...</p>
  }

  const shown = page.apis.filter((a) => a.is_public).length

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <section>
        <h1 className="text-3xl font-bold tracking-tight">Status Page</h1>
        <p className="text-[13px] muted">
          Share a public page that shows whether your services are up. Visitors need no account.
        </p>
      </section>

      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {note && <p className="text-sm" style={{ color: 'var(--ok-fg)' }}>{note}</p>}

      <section className="card card-indigo flex flex-col gap-4" style={{ padding: 24 }}>
        <header className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Public status page</h2>
            <p className="text-xs muted">
              {page.enabled ? 'On. Anyone with the link can see it.' : 'Off. The page does not exist yet.'}
            </p>
          </div>
          <button className={page.enabled ? 'btn-ghost' : 'btn-primary'} disabled={busy} onClick={toggleEnabled}>
            {page.enabled ? 'Turn off' : 'Turn on'}
          </button>
        </header>

        {page.enabled && (
          <>
            <div className="inset flex flex-wrap items-center justify-between gap-3" style={{ padding: 12 }}>
              <a href={link} target="_blank" rel="noreferrer" className="mono text-xs break-all"
                style={{ color: 'var(--info-fg)' }}>{link}</a>
              <div className="flex gap-2">
                <button className="btn-sm" onClick={copy}>Copy link</button>
                <button className="btn-sm btn-sm-danger" disabled={busy} onClick={rotate}>Replace link</button>
              </div>
            </div>
            <p className="text-xs muted">
              The link is long and random, so only people you share it with can find it. If it ends up
              somewhere it should not be, replace it. The old link stops working right away.
            </p>

            <form onSubmit={saveTitle} className="flex flex-col sm:flex-row gap-3 sm:items-end">
              <label className="flex flex-col gap-1.5 flex-1">
                <span className="label">Page title</span>
                <input className="field" maxLength={80} placeholder="Service status" value={title}
                  onChange={(e) => setTitle(e.target.value)} />
              </label>
              <button className="btn-primary" disabled={busy}>Save title</button>
            </form>
          </>
        )}
      </section>

      <section className="card card-teal flex flex-col gap-3" style={{ padding: 24 }}>
        <header>
          <h2 className="font-semibold">Services on the page</h2>
          <p className="text-xs muted">
            Only the name, current status, 30-day uptime and incident times are public. URLs, headers and
            error details are never shown. Nothing appears until you tick it.
          </p>
        </header>

        {page.apis.length === 0 ? (
          <p className="text-sm muted">You have no APIs yet. Add one on the API Management page.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {page.apis.map((a) => (
              <label key={a.id} className="inset flex items-center justify-between gap-3 cursor-pointer"
                style={{ padding: 12 }}>
                <span className="flex items-center gap-3 min-w-0">
                  <input type="checkbox" checked={a.is_public} disabled={busy} onChange={() => toggleApi(a)} />
                  <span className="font-medium truncate">{a.name}</span>
                </span>
                {!a.is_active && <span className="pill pill-paused">Paused</span>}
              </label>
            ))}
          </div>
        )}

        {page.enabled && shown === 0 && page.apis.length > 0 && (
          <p className="text-xs" style={{ color: 'var(--warn-fg)' }}>
            No service is ticked, so the page will be empty.
          </p>
        )}
        {!page.enabled && shown > 0 && (
          <p className="text-xs muted">{shown} service{shown > 1 ? 's' : ''} ticked. Turn the page on to publish.</p>
        )}
      </section>

      {page.enabled && <StatusBranding publicKey={page.apis.filter((a) => a.is_public).map((a) => a.id).join()} />}

      {page.enabled && page.apis.some((a) => a.is_public) && (
        <section className="card card-pink flex flex-col gap-3" style={{ padding: 24 }}>
          <header>
            <h2 className="font-semibold">Badges</h2>
            <p className="text-xs muted">
              Paste a badge into a README or a website. It updates by itself. Replacing your status page link
              also changes the badge addresses.
            </p>
          </header>
          {page.apis.filter((a) => a.is_public).map((a) => {
            const base = `${API_BASE}/public/badge/${page.slug}/${a.id}`
            return (
              <div key={a.id} className="inset flex flex-col gap-2" style={{ padding: 12 }}>
                <p className="font-medium">{a.name}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <img src={`${base}/uptime.svg`} alt={`${a.name} uptime badge`} height="20" />
                  <img src={`${base}/status.svg`} alt={`${a.name} status badge`} height="20" />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-sm" onClick={() => copyText(`[![uptime](${base}/uptime.svg)](${link})`, 'Uptime badge')}>
                    Copy uptime badge
                  </button>
                  <button className="btn-sm" onClick={() => copyText(`[![status](${base}/status.svg)](${link})`, 'Status badge')}>
                    Copy status badge
                  </button>
                </div>
              </div>
            )
          })}
        </section>
      )}
    </div>
  )
}
