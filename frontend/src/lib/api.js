const BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

export const getToken = () => localStorage.getItem('token')
export const getRole = () => localStorage.getItem('role')

export const setSession = (token, email, role) => {
  localStorage.setItem('token', token)
  localStorage.setItem('email', email)
  localStorage.setItem('role', role)
}

export const clearSession = () => {
  localStorage.removeItem('token')
  localStorage.removeItem('email')
  localStorage.removeItem('role')
}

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

// ---------- Helpers ----------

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

export const getAllIncidents = () => apiFetch('/alerts/incidents').then(parse)
export const getAllRules = () => apiFetch('/alerts/admin/rules').then(parse)

// ---------- Profile ----------

export const updateEmail = (email, password) =>
  apiFetch('/auth/me', jsonOpts('PATCH', { email, password })).then(parse)

export const changePassword = (old_password, new_password) =>
  apiFetch('/auth/change-password', jsonOpts('POST', { old_password, new_password })).then(parse)

// ---------- Admin stats / reports ----------

export const getAdminStats = () => apiFetch('/admin/stats').then(parse)
export const getAdminReport = (hours) =>
  apiFetch(`/admin/reports?hours=${hours}`).then(parse)

// ---------- Admin API control / quota ----------

export const getQuota = () => apiFetch('/apis/quota').then(parse)

export const updateApi = (id, patch) =>
  apiFetch(`/apis/${id}`, jsonOpts('PATCH', patch)).then(parse)

export const deleteApi = (id) =>
  apiFetch(`/apis/${id}`, { method: 'DELETE' }).then(parse)

export const setUserQuota = (userId, api_quota) =>
  apiFetch(`/admin/users/${userId}/quota`, jsonOpts('PATCH', { api_quota })).then(parse)
// ---------- Performance analysis ----------

export const getAnalysis = (apiId, hours) =>
  apiFetch(`/apis/${apiId}/analysis?hours=${hours}`).then(parse)

export const getRiskSummary = () => apiFetch('/risk/summary').then(parse)

export const getAnomalies = (apiId, hours) =>
  apiFetch(`/apis/${apiId}/anomalies?hours=${hours}`).then(parse)

export const getForecast = (apiId) =>
  apiFetch(`/apis/${apiId}/forecast`).then(parse)

export const forgotPassword = (email) =>
  apiFetch('/auth/forgot-password', jsonOpts('POST', { email })).then(parse)

export const resetPassword = (token, new_password) =>
  apiFetch('/auth/reset-password', jsonOpts('POST', { token, new_password })).then(parse)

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

