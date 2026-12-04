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