// Shared helpers for the user-side pages.

export const ACCENTS = ['indigo', 'pink', 'teal', 'amber']

// m = one window from /apis/{id}/metrics (for example metrics['24h'])
export function getStatus(m) {
  if (!m || !m.total_checks) return 'nodata'
  if (m.uptime_percent < 90) return 'down'
  if (m.uptime_percent < 99 || m.avg_ms > 1500) return 'degraded'
  return 'up'
}

export const STATUS = {
  up: { label: 'Up', pill: 'pill-ok' },
  degraded: { label: 'Degraded', pill: 'pill-warn' },
  down: { label: 'Down', pill: 'pill-err' },
  nodata: { label: 'No data', pill: 'pill-paused' },
  paused: { label: 'Paused', pill: 'pill-paused' },
}

export const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }

const RANK = { down: 0, degraded: 1, up: 2, nodata: 3, paused: 4 }
export const statusRank = (s) => RANK[s] ?? 9

export function timeAgo(d) {
  if (!d) return '-'
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString() : '-')
export const fmtClock = (d) =>
  new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const fmtDay = (d) =>
  new Date(d).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
export const ms = (v) => (v == null ? '-' : `${Math.round(v)} ms`)
