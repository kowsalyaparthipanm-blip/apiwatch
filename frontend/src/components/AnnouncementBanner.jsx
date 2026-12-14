import { useEffect, useState } from 'react'
import { getActiveAnnouncements } from '../lib/api'

const LEVEL = {
  info: { cls: 'banner-info', icon: 'campaign' },
  warning: { cls: 'banner-warn', icon: 'warning' },
  critical: { cls: 'banner-err', icon: 'error' },
}
const KEY = 'dismissed_announcements'

function readDismissed() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}

// Shows admin announcements to everyone who is signed in. Dismissing hides it in this browser only.
export default function AnnouncementBanner() {
  const [list, setList] = useState([])
  const [dismissed, setDismissed] = useState(readDismissed)

  useEffect(() => {
    let alive = true
    const load = () =>
      getActiveAnnouncements().then((d) => alive && setList(Array.isArray(d) ? d : [])).catch(() => {})
    load()
    const t = setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  function dismiss(id) {
    const next = [...dismissed, id].slice(-50)
    setDismissed(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }

  const visible = list.filter((a) => a.sticky || !dismissed.includes(a.id))
  if (visible.length === 0) return null

  return (
    <div className="max-w-7xl w-full mx-auto px-6 pt-4 flex flex-col gap-2">
      {visible.map((a) => {
        const l = LEVEL[a.level] || LEVEL.info
        return (
          <div key={a.id} className={`banner ${l.cls}`} role="status">
            <span className="material-symbols-outlined" style={{ fontSize: 20 }}>{l.icon}</span>
            <p className="flex-1 text-sm">{a.message}</p>
            {!a.sticky && (
              <button onClick={() => dismiss(a.id)} aria-label="Dismiss announcement" className="muted">
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>close</span>
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
