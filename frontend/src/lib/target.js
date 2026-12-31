// What to show under a monitor's name: the URL for an HTTP monitor, a plain sentence for a heartbeat.
export const isHeartbeat = (a) => a?.check_type === 'heartbeat'

export function everyLabel(sec) {
  if (!sec) return '-'
  if (sec % 86400 === 0) return sec === 86400 ? 'day' : `${sec / 86400} days`
  if (sec % 3600 === 0) return sec === 3600 ? 'hour' : `${sec / 3600} hours`
  if (sec % 60 === 0) return sec === 60 ? 'minute' : `${sec / 60} minutes`
  return `${sec} seconds`
}

export function describeTarget(a) {
  if (a?.check_type === 'tcp' || a?.check_type === 'dns') return a.url
  if (!isHeartbeat(a)) return `${a.method || 'GET'} ${a.url}`
  return `Heartbeat: expects a ping every ${everyLabel(a.interval_seconds)}`
}
