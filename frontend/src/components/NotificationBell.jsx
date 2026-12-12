import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getNotifications, markNotificationsRead } from '../lib/api'
import { timeAgo } from '../lib/format'

const ICONS = {
  incident: { icon: 'report', color: 'var(--err-fg)' },
  signup: { icon: 'person_add', color: 'var(--ok-fg)' },
  locked: { icon: 'lock', color: 'var(--warn-fg)' },
  quota: { icon: 'upgrade', color: 'var(--info-fg)' },
}

// Admin-only bell for the navbar. Polls every 15s while closed.
export default function NotificationBell() {
  const navigate = useNavigate()
  const box = useRef(null)
  const [open, setOpen] = useState(false)
  const [data, setData] = useState({ unread: 0, items: [] })

  useEffect(() => {
    if (open) return   // keep the list steady while the admin is reading it
    let alive = true
    const load = () =>
      getNotifications()
        .then((d) => alive && setData({ unread: d.unread || 0, items: Array.isArray(d.items) ? d.items : [] }))
        .catch(() => {})
    load()
    const t = setInterval(load, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && data.unread > 0) {
      // rows stay highlighted until the panel closes; the badge clears right away
      try { await markNotificationsRead() } catch { /* ignore */ }
      setData((d) => ({ ...d, unread: 0 }))
    }
  }

  function go(item) {
    setOpen(false)
    navigate(item.link)
  }

  return (
    <div className="relative" ref={box}>
      <button onClick={toggle} aria-label={`Notifications${data.unread ? `, ${data.unread} unread` : ''}`}
        aria-expanded={open} className="relative w-9 h-9 rounded-lg flex items-center justify-center"
        style={{ background: 'var(--surface)', color: 'var(--text)' }}>
        <span className="material-symbols-outlined" style={{ fontSize: 20 }}>notifications</span>
        {data.unread > 0 && (
          <span className="absolute -top-1 -right-1 mono text-[10px] font-semibold text-white rounded-full flex items-center justify-center"
            style={{ background: '#dc2626', minWidth: 18, height: 18, padding: '0 4px' }}>
            {data.unread > 99 ? '99+' : data.unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 z-50 rounded-xl overflow-hidden"
          style={{ width: 'min(360px, calc(100vw - 24px))', background: 'var(--surface)', color: 'var(--text)',
            border: '1px solid var(--outline-variant)', boxShadow: 'var(--shadow-md)' }}>
          <div className="px-4 py-3 text-sm font-semibold" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
            Notifications
          </div>
          <div className="overflow-y-auto" style={{ maxHeight: 380 }}>
            {data.items.length === 0 && (
              <p className="px-4 py-6 text-sm muted">Nothing new in the last 7 days.</p>
            )}
            {data.items.map((n) => {
              const meta = ICONS[n.type] || ICONS.incident
              return (
                <button key={n.key} onClick={() => go(n)}
                  className="w-full text-left flex gap-3 px-4 py-3 hover:opacity-90"
                  style={{ background: n.unread ? 'var(--info-bg)' : 'transparent',
                    borderBottom: '1px solid var(--outline-variant)' }}>
                  <span className="material-symbols-outlined shrink-0" style={{ fontSize: 20, color: meta.color }}>
                    {meta.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{n.title}</span>
                    {n.text && <span className="block text-xs muted truncate">{n.text}</span>}
                    <span className="block text-xs muted mt-0.5">{timeAgo(n.time)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
