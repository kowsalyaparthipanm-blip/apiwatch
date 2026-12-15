// Shared by the user-side pages: how an API's status is worked out from its 1-hour metrics.
export function getStatus(m) {
  if (!m || !m.total_checks) return 'nodata'
  if (m.uptime_percent < 90) return 'down'
  if (m.uptime_percent < 99 || m.avg_ms > 1500) return 'degraded'
  return 'up'
}

export const STATUS = {
  up: { label: 'Up', pill: 'pill-ok', rank: 3 },
  degraded: { label: 'Degraded', pill: 'pill-warn', rank: 1 },
  down: { label: 'Down', pill: 'pill-err', rank: 0 },
  nodata: { label: 'No data', pill: 'pill-paused', rank: 2 },
  paused: { label: 'Paused', pill: 'pill-paused', rank: 4 },
}

export const RISK_PILL = { low: 'pill-ok', medium: 'pill-warn', high: 'pill-err' }
