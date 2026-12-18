// Endpoint helpers used by the user-side pages (kept separate from lib/api.js).
import { apiFetch } from './api'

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

export const listMyApis = () => apiFetch('/apis').then(parse)
export const getApiMetrics = (id) => apiFetch(`/apis/${id}/metrics`).then(parse)
export const addApi = (payload) => apiFetch('/apis', jsonOpts('POST', payload)).then(parse)

// Loads every API of the signed-in user together with its metrics windows
export async function loadApisWithMetrics() {
  const apis = await listMyApis()
  const metrics = await Promise.all(apis.map((a) => getApiMetrics(a.id).catch(() => null)))
  return apis.map((a, i) => ({ ...a, metrics: metrics[i] }))
}
