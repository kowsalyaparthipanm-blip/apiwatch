const BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'
export const API_BASE = BASE

// ---------- Session ----------

export const getToken = () => localStorage.getItem('token')
export const getRole = () => localStorage.getItem('role')

export const setSession = (token, email, role) => {
  localStorage.setItem('token', token)
  localStorage.setItem('email', email)
  localStorage.setItem('role', role)
}

export const setToken = (token) => localStorage.setItem('token', token)

export const clearSession = () => {
  localStorage.removeItem('token')
  localStorage.removeItem('email')
  localStorage.removeItem('role')
}

// ---------- Core fetch + helpers ----------

export async function apiFetch(path, options = {}) {
  const token = getToken()
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  })
  if (res.status === 401 && !path.startsWith('/auth/')) {
    clearSession()
    window.location.href = '/login'
  }
  return res
}

async function parse(res) {
  if (!res.ok) {
    let msg = `Error ${res.status}`
    try {
      const d = await res.json()
      msg = typeof d.detail === 'string' ? d.detail : JSON.stringify(d.detail)
    } catch {
      // ignore
    }
    throw new Error(msg)
  }
  return res.status === 204 ? null : res.json()
}

const jsonOpts = (method, body) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

// Polls /health until the server wakes up (max ~90s)
export async function pingServer(timeoutMs = 90000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 8000)
      const res = await fetch(`${BASE}/health`, { signal: ctrl.signal })
      clearTimeout(t)
      if (res.ok) return true
    } catch {
      // still sleeping, retry
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  return false
}

// ---------- Auth / profile ----------

export const updateEmail = (email, password) =>
  apiFetch('/auth/me', jsonOpts('PATCH', { email, password })).then(parse)

export const changePassword = (old_password, new_password) =>
  apiFetch('/auth/change-password', jsonOpts('POST', { old_password, new_password })).then(parse)

export const forgotPassword = (email) =>
  apiFetch('/auth/forgot-password', jsonOpts('POST', { email })).then(parse)

export const resetPassword = (token, new_password) =>
  apiFetch('/auth/reset-password', jsonOpts('POST', { token, new_password })).then(parse)

// ---------- APIs, quota, per-API insights ----------

export const getQuota = () => apiFetch('/apis/quota').then(parse)

export const updateApi = (id, patch) =>
  apiFetch(`/apis/${id}`, jsonOpts('PATCH', patch)).then(parse)

export const deleteApi = (id) =>
  apiFetch(`/apis/${id}`, { method: 'DELETE' }).then(parse)

export const getAnalysis = (apiId, hours) =>
  apiFetch(`/apis/${apiId}/analysis?hours=${hours}`).then(parse)

export const getAnomalies = (apiId, hours) =>
  apiFetch(`/apis/${apiId}/anomalies?hours=${hours}`).then(parse)

export const getForecast = (apiId) =>
  apiFetch(`/apis/${apiId}/forecast`).then(parse)

export const getRiskSummary = () => apiFetch('/risk/summary').then(parse)

// A 429 from the server carries { message, retry_after }. Turn it into an Error with .retryAfter
// so buttons can show a countdown.
async function rateLimitError(res) {
  let message = 'Too many requests. Please try again shortly.'
  let retryAfter = 10
  try {
    const d = await res.json()
    if (d.detail && typeof d.detail === 'object') {
      message = d.detail.message || message
      retryAfter = d.detail.retry_after || retryAfter
    }
  } catch { /* keep defaults */ }
  const err = new Error(message)
  err.retryAfter = retryAfter
  return err
}

async function postLimited(path, body) {
  const res = await apiFetch(path, body === undefined ? { method: 'POST' } : jsonOpts('POST', body))
  if (res.status === 429) throw await rateLimitError(res)
  return parse(res)
}

// Run one check right now (rate limited by the server)
export const checkNow = (apiId) => postLimited(`/apis/${apiId}/check-now`)

// ---------- SLA, check settings ----------
export const getSla = (apiId, days = 30) => apiFetch(`/apis/${apiId}/sla?days=${days}`).then(parse)
export const updateApiOptions = (apiId, patch) =>
  apiFetch(`/apis/${apiId}/options`, jsonOpts('PATCH', patch)).then(parse)
// Runs one check with the given settings and saves nothing
export const testApiOptions = (apiId, candidate) => postLimited(`/apis/${apiId}/options/test`, candidate)

// ---------- public status page ----------
export const getStatusPage = () => apiFetch('/status-page/me').then(parse)
export const updateStatusPage = (patch) => apiFetch('/status-page/me', jsonOpts('PUT', patch)).then(parse)
export const rotateStatusPage = () => apiFetch('/status-page/me/rotate', { method: 'POST' }).then(parse)

// No login: this is what visitors of a shared status link load
export async function getPublicStatus(slug) {
  const res = await fetch(`${BASE}/public/status/${encodeURIComponent(slug)}`)
  if (!res.ok) {
    const err = new Error(`Error ${res.status}`)
    err.status = res.status
    throw err
  }
  return res.json()
}

// ---------- my Slack / Discord webhook ----------
export const getMyWebhook = () => apiFetch('/me/webhook').then(parse)
export const setMyWebhook = (url) => apiFetch('/me/webhook', jsonOpts('PUT', { url })).then(parse)
export const removeMyWebhook = () => apiFetch('/me/webhook', { method: 'DELETE' }).then(parse)
export const testMyWebhook = () => postLimited('/me/webhook/test')

// ---------- helpers for the API form and settings ----------
// FastAPI sends validation errors as a JSON list. Show the first one in plain words.
export function prettyError(err) {
  const msg = err?.message || 'Something went wrong'
  if (msg.startsWith('[')) {
    try {
      const first = JSON.parse(msg)[0]
      const field = Array.isArray(first.loc) ? first.loc.filter((x) => x !== 'body').join(' ') : ''
      const text = (first.msg || '').replace(/^Value error, /, '')
      return field ? `${field}: ${text}` : text
    } catch { /* fall through */ }
  }
  return msg
}

export const getMyApis = () => apiFetch('/apis').then(parse)
export const getApiOne = (id) => apiFetch(`/apis/${id}`).then(parse)
export const addApi = (payload) => apiFetch('/apis', jsonOpts('POST', payload)).then(parse)
export const checkSsl = (apiId) => postLimited(`/apis/${apiId}/ssl-check`)

// ---------- maintenance windows ----------
export const getMaintenance = () => apiFetch('/maintenance').then(parse)
export const createMaintenance = (body) => apiFetch('/maintenance', jsonOpts('POST', body)).then(parse)
export const deleteMaintenance = (id) => apiFetch(`/maintenance/${id}`, { method: 'DELETE' }).then(parse)

// ---------- my bell (not the admin one) ----------
export const getMyNotifications = () => apiFetch('/me/notifications').then(parse)
export const markMyNotificationsRead = (ids) =>
  apiFetch('/me/notifications/read', jsonOpts('POST', ids ? { ids } : {})).then(parse)

// ---------- email preferences ----------
export const getPreferences = () => apiFetch('/me/preferences').then(parse)
export const updatePreferences = (patch) => apiFetch('/me/preferences', jsonOpts('PUT', patch)).then(parse)
export const sendSummaryTest = () => postLimited('/me/summary/test')

// ---------- Alerts ----------

export const getRules = (apiId) =>
  apiFetch(`/alerts/rules?api_id=${apiId}`).then(parse)

export const createRule = (data) =>
  apiFetch('/alerts/rules', jsonOpts('POST', data)).then(parse)

export const toggleRule = (id) =>
  apiFetch(`/alerts/rules/${id}/toggle`, { method: 'PATCH' }).then(parse)

export const deleteRule = (id) =>
  apiFetch(`/alerts/rules/${id}`, { method: 'DELETE' }).then(parse)

export const getIncidents = (apiId) =>
  apiFetch(`/alerts/incidents?api_id=${apiId}`).then(parse)

// ---------- Admin panel ----------

export const getAdminStats = () => apiFetch('/admin/stats').then(parse)
export const getAdminReport = (hours) =>
  apiFetch(`/admin/reports?hours=${hours}`).then(parse)
export const getAdminRisk = () => apiFetch('/admin/risk').then(parse)
export const getAdminUsers = () => apiFetch('/admin/users').then(parse)
export const getAdminApis = () => apiFetch('/admin/apis').then(parse)
export const getAdminForecast = () => apiFetch('/admin/forecast').then(parse)
export const getAdminAnalytics = (hours) =>
  apiFetch(`/admin/analytics?hours=${hours}`).then(parse)
export const getAdminUserDetail = (id) =>
  apiFetch(`/admin/users/${id}/detail`).then(parse)
export const getSystemHealth = () => apiFetch('/admin/system').then(parse)

// Settings, platform alert status and failed-login lockout
export const getAdminSettings = () => apiFetch('/admin/settings').then(parse)
export const saveAdminSettings = (settings) =>
  apiFetch('/admin/settings', jsonOpts('PUT', settings)).then(parse)
export const getLockedAccounts = () => apiFetch('/admin/security/locked').then(parse)
export const unlockAccount = (id) =>
  apiFetch(`/admin/users/${id}/unlock`, { method: 'POST' }).then(parse)

// params: { action, result, hours, q, limit }; empty values are skipped
export const getAudit = (params = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== '' && v != null)
  ).toString()
  return apiFetch(`/admin/audit${qs ? `?${qs}` : ''}`).then(parse)
}

export const getAllIncidents = () => apiFetch('/alerts/incidents').then(parse)
export const getIncidentStats = (hours = 168) =>
  apiFetch(`/alerts/incidents/stats?hours=${hours}`).then(parse)
export const ackIncident = (id) =>
  apiFetch(`/alerts/incidents/${id}/ack`, { method: 'POST' }).then(parse)
export const getIncidentNotes = (id) =>
  apiFetch(`/alerts/incidents/${id}/notes`).then(parse)
export const addIncidentNote = (id, body) =>
  apiFetch(`/alerts/incidents/${id}/notes`, jsonOpts('POST', { body })).then(parse)
export const getAllRules = () => apiFetch('/alerts/admin/rules').then(parse)

export const setUserQuota = (userId, api_quota) =>
  apiFetch(`/admin/users/${userId}/quota`, jsonOpts('PATCH', { api_quota })).then(parse)

export const setUserStatus = (id, is_active) =>
  apiFetch(`/admin/users/${id}/status`, jsonOpts('PATCH', { is_active })).then(parse)

export const setUserRole = (id, role) =>
  apiFetch(`/admin/users/${id}/role`, jsonOpts('PATCH', { role })).then(parse)

export const deleteUser = (id) =>
  apiFetch(`/admin/users/${id}`, { method: 'DELETE' }).then(parse)

// bulk actions: action = suspend | reactivate | delete (users), pause | resume | delete (apis)
export const bulkUsers = (ids, action) =>
  apiFetch('/admin/users/bulk', jsonOpts('POST', { ids, action })).then(parse)

export const bulkApis = (ids, action) =>
  apiFetch('/admin/apis/bulk', jsonOpts('POST', { ids, action })).then(parse)

// ---------- Notifications bell (admin) ----------

export const getNotifications = () => apiFetch('/admin/notifications').then(parse)
export const markNotificationsRead = () =>
  apiFetch('/admin/notifications/read', { method: 'POST' }).then(parse)

// ---------- Quota requests ----------

// user side
export const createQuotaRequest = (extra_apis, reason) =>
  apiFetch('/quota-requests', jsonOpts('POST', { extra_apis, reason })).then(parse)
export const getMyQuotaRequests = () => apiFetch('/quota-requests/mine').then(parse)

// admin side: status = pending | approved | rejected | all
export const getQuotaRequests = (status = 'all') =>
  apiFetch(`/admin/quota-requests?status=${status}`).then(parse)
export const approveQuotaRequest = (id, note, extra_apis) =>
  apiFetch(`/admin/quota-requests/${id}/approve`, jsonOpts('POST', { note, extra_apis })).then(parse)
export const rejectQuotaRequest = (id, note) =>
  apiFetch(`/admin/quota-requests/${id}/reject`, jsonOpts('POST', { note })).then(parse)

// ---------- Announcements ----------

export const getActiveAnnouncements = () => apiFetch('/announcements/active').then(parse)
export const getAnnouncements = () => apiFetch('/admin/announcements').then(parse)
export const createAnnouncement = (data) =>
  apiFetch('/admin/announcements', jsonOpts('POST', data)).then(parse)
export const setAnnouncementActive = (id, is_active) =>
  apiFetch(`/admin/announcements/${id}`, jsonOpts('PATCH', { is_active })).then(parse)
export const deleteAnnouncement = (id) =>
  apiFetch(`/admin/announcements/${id}`, { method: 'DELETE' }).then(parse)

// ---------- Admin insights & suspicious activity ----------

export const getInsights = () => apiFetch('/admin/insights').then(parse)
export const getSuspicious = () => apiFetch('/admin/suspicious').then(parse)

// ---------- Digest email, webhook test, force logout ----------

export const sendDigestPreview = () => apiFetch('/admin/digest/send', { method: 'POST' }).then(parse)
export const testWebhook = (url) =>
  apiFetch('/admin/webhook/test', jsonOpts('POST', { url })).then(parse)
export const forceLogoutUser = (id) =>
  apiFetch(`/admin/users/${id}/logout`, { method: 'POST' }).then(parse)

// ---------- live view, analytics, CSV ----------
export const getLive = () => apiFetch('/me/live').then(parse)
export const getAnalytics = (hours, apiId) =>
  apiFetch(`/me/analytics?hours=${hours}${apiId ? `&api_id=${apiId}` : ''}`).then(parse)

// The CSV needs the login token, so it is fetched and saved from here instead of a plain link.
export async function downloadCsv(hours, kind, apiId) {
  const res = await apiFetch(
    `/me/analytics/export?hours=${hours}&kind=${kind}${apiId ? `&api_id=${apiId}` : ''}`
  )
  if (res.status === 429) throw await rateLimitError(res)
  if (!res.ok) await parse(res)
  const blob = await res.blob()
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'apiwatch.csv'
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return { truncated: res.headers.get('X-Truncated') === 'true' }
}

// ---------- incident detail ----------
export const getIncidentDetail = (id) => apiFetch(`/alerts/incidents/${id}/detail`).then(parse)
export const addIncidentUpdate = (id, message, isPublic) =>
  apiFetch(`/alerts/incidents/${id}/updates`, jsonOpts('POST', { message, public: isPublic })).then(parse)
export const deleteIncidentUpdate = (id, updateId) =>
  apiFetch(`/alerts/incidents/${id}/updates/${updateId}`, { method: 'DELETE' }).then(parse)
export const setRuleChannels = (ruleId, patch) =>
  apiFetch(`/alerts/rules/${ruleId}/channels`, jsonOpts('PATCH', patch)).then(parse)

// ---------- security ----------
export const get2fa = () => apiFetch('/me/2fa').then(parse)
export const setup2fa = () => apiFetch('/me/2fa/setup', { method: 'POST' }).then(parse)
export const enable2fa = (code) => apiFetch('/me/2fa/enable', jsonOpts('POST', { code })).then(parse)
export const disable2fa = (password, code) =>
  apiFetch('/me/2fa/disable', jsonOpts('POST', { password, code })).then(parse)
export const newRecoveryCodes = (password, code) =>
  apiFetch('/me/2fa/recovery-codes', jsonOpts('POST', { password, code })).then(parse)
export const revokeAllSessions = () => apiFetch('/me/sessions/revoke-all', { method: 'POST' }).then(parse)
export const getSessions = () => apiFetch('/me/sessions').then(parse)
export const revokeSession = (id) => apiFetch(`/me/sessions/${id}`, { method: 'DELETE' }).then(parse)
export const getAdminUser2fa = (userId) => apiFetch(`/admin/users/${userId}/2fa`).then(parse)
export const resetAdminUser2fa = (userId) => apiFetch(`/admin/users/${userId}/2fa/reset`, { method: 'POST' }).then(parse)

// ---------- heartbeat (cron job) monitors ----------
export const createHeartbeat = (data) => apiFetch('/heartbeats', jsonOpts('POST', data)).then(parse)
export const getHeartbeatToken = (id) => apiFetch(`/heartbeats/${id}/token`).then(parse)
export const rotateHeartbeat = (id) => apiFetch(`/heartbeats/${id}/rotate`, { method: 'POST' }).then(parse)
export const updateHeartbeat = (id, data) => apiFetch(`/heartbeats/${id}`, jsonOpts('PATCH', data)).then(parse)

// ---------- recurring maintenance ----------
export const getSchedules = () => apiFetch('/maintenance-schedules').then(parse)
export const createSchedule = (data) => apiFetch('/maintenance-schedules', jsonOpts('POST', data)).then(parse)
export const toggleSchedule = (id) => apiFetch(`/maintenance-schedules/${id}/toggle`, { method: 'PATCH' }).then(parse)
export const deleteSchedule = (id) => apiFetch(`/maintenance-schedules/${id}`, { method: 'DELETE' }).then(parse)

// ---------- onboarding ----------
export const getOnboarding = () => apiFetch('/me/onboarding').then(parse)
export const dismissOnboarding = () => apiFetch('/me/onboarding/dismiss', { method: 'POST' }).then(parse)

// ---------- API tokens ----------
export const listApiTokens = () => apiFetch('/me/tokens').then(parse)
export const createApiToken = (body) => postLimited('/me/tokens', body)
export const revokeApiToken = (id) => apiFetch(`/me/tokens/${id}`, { method: 'DELETE' }).then(parse)

// ---------- Alert channels ----------
export const listChannels = () => apiFetch('/me/channels').then(parse)
export const addChannel = (body) => postLimited('/me/channels', body)
export const toggleChannel = (id, enabled) => apiFetch(`/me/channels/${id}`, jsonOpts('PATCH', { enabled })).then(parse)
export const removeChannel = (id) => apiFetch(`/me/channels/${id}`, { method: 'DELETE' }).then(parse)
export const testChannel = (id) => postLimited(`/me/channels/${id}/test`)

// ---------- Account ----------
export const getAccount = () => apiFetch('/me/account').then(parse)
export const exportMyData = () => apiFetch('/me/account/export')
export const requestDeletion = (body) => postLimited('/me/account/delete', body)
export const cancelDeletion = () => postLimited('/me/account/delete/cancel')

export const createNetworkMonitor = (body) => postLimited('/network-monitors', body)

export const getBranding = () => apiFetch('/status-page/me/branding').then(parse)
export const saveBranding = (body) => apiFetch('/status-page/me/branding', jsonOpts('PUT', body)).then(parse)
export const uploadLogo = (file) => apiFetch('/status-page/me/logo', { method: 'PUT', body: file, headers: { 'Content-Type': 'application/octet-stream' } }).then(parse)
export const removeLogo = () => apiFetch('/status-page/me/logo', { method: 'DELETE' }).then(parse)

export const getSlaPdf = (month) => apiFetch(`/me/sla-report?month=${encodeURIComponent(month)}`)

// ---------- Team ----------
export const getTeam = () => apiFetch('/me/team').then(parse)
export const inviteMember = (email) => postLimited('/me/team', { email })
export const acceptInvite = (token) => postLimited('/me/team/accept', { token })
export const removeMember = (id) => apiFetch(`/me/team/${id}`, { method: 'DELETE' }).then(parse)
export const getSharedMonitors = (ownerId) => apiFetch(`/me/team/shared/${ownerId}`).then(parse)

// ---------- Status page subscribers (no login) ----------
const publicPost = async (path, body) => {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Please check the email address and try again.')
  return data
}
export const subscribeStatus = (slug, email) => publicPost(`/public/status/${encodeURIComponent(slug)}/subscribe`, { email })
export const subscriptionAction = (body) => publicPost('/public/subscription', body)

export const listDomains = () => apiFetch('/me/domains').then(parse)
export const addDomain = (domain) => postLimited('/me/domains', { domain })
export const removeDomain = (id) => apiFetch(`/me/domains/${id}`, { method: 'DELETE' }).then(parse)

export const updateNetworkMonitor = (id, body) => apiFetch(`/network-monitors/${id}`, jsonOpts('PUT', body)).then(parse)
export const getSlaEmail = () => apiFetch('/me/sla-report/email').then(parse)
export const setSlaEmail = (enabled) => apiFetch('/me/sla-report/email', jsonOpts('PUT', { enabled })).then(parse)

export const setRuleTargets = (id, channel_ids) => apiFetch(`/alerts/rules/${id}/targets`, jsonOpts('PUT', { channel_ids })).then(parse)
export const getSharedDetail = (owner, id) => apiFetch(`/me/team/shared/${owner}/${id}`).then(parse)
export const cancelByLink = (body) => publicPost('/public/cancel-deletion', body)

export const getAttention = () => apiFetch('/me/dashboard/attention').then(parse)
export const setBulkGroup = (ids, group_name) => apiFetch('/me/dashboard/group', jsonOpts('PUT', { ids, group_name })).then(parse)
export const getCompare = (ids, span) => apiFetch(`/me/dashboard/compare?span=${span}&${ids.map((i) => `ids=${i}`).join('&')}`).then(parse)
export const importMonitors = (rows) => postLimited('/me/dashboard/import', { rows })

export const getTagged = () => apiFetch('/me/dashboard/monitors').then(parse)
export const setTags = (ids, tags) => apiFetch('/me/dashboard/tags', jsonOpts('PUT', { ids, tags })).then(parse)

export const bulkAction = (ids, action) => apiFetch('/me/dashboard/bulk', jsonOpts('POST', { ids, action })).then(parse)
export const setMemberRole = (id, role) => apiFetch(`/me/team/${id}/role`, jsonOpts('PUT', { role })).then(parse)
export const editShared = (owner, id, body) => apiFetch(`/me/team/shared/${owner}/${id}`, jsonOpts('PATCH', body)).then(parse)

export const getIncidentSummary = (id) => postLimited(`/me/incidents/${id}/summary`)
