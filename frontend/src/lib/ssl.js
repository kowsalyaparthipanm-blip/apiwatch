// Label and colour for the SSL certificate of one API (null = nothing to show)
export function sslInfo(api) {
  if (!api || api.ssl_monitor === false || !/^https:\/\//i.test(api.url || '')) return null
  if (!api.ssl_expires_at) {
    return api.ssl_error
      ? { days: null, label: 'SSL: not readable', pill: 'pill-paused', title: api.ssl_error }
      : null
  }
  const days = Math.floor((new Date(api.ssl_expires_at).getTime() - Date.now()) / 86400000)
  const date = new Date(api.ssl_expires_at).toLocaleDateString()
  if (days < 0) return { days, label: 'SSL expired', pill: 'pill-err', title: `Expired on ${date}` }
  if (days <= 3) return { days, label: `SSL: ${days}d left`, pill: 'pill-err', title: `Expires on ${date}` }
  if (days <= 14) return { days, label: `SSL: ${days}d left`, pill: 'pill-warn', title: `Expires on ${date}` }
  return { days, label: `SSL: ${days}d left`, pill: 'pill-ok', title: `Expires on ${date}` }
}
