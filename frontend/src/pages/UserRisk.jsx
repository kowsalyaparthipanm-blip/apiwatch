import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAnomalies, getForecast } from '../lib/api'
import { listMyApis } from '../lib/userApi'
import { RISK_PILL, ms } from '../lib/status'

const TREND = {
  degrading: { label: 'Getting slower', color: 'var(--err-fg)' },
  improving: { label: 'Getting faster', color: 'var(--ok-fg)' },
  stable: { label: 'Stable', color: undefined },
}

function RiskCard({ item, accent }) {
  const { api, risk, fc } = item
  return (
    <article className={`card card-${accent} flex flex-col gap-3`}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{api.name}</h2>
        {risk?.ready
          ? <span className={`pill ${RISK_PILL[risk.risk_level]}`}>Risk: {risk.risk_level} ({risk.risk_score})</span>
          : <span className="pill pill-paused">Learning...</span>}
      </header>

      {!risk?.ready ? (
        <p className="text-sm muted">
          Collecting data: {risk?.checks ?? 0} of {risk?.needed ?? 30} checks needed before the risk score is reliable.
        </p>
      ) : (
        <>
          <ul className="text-sm flex flex-col gap-1" style={{ listStyle: 'disc', paddingLeft: 18 }}>
            {risk.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
          <div className="grid grid-cols-3 gap-2 pt-3" style={{ borderTop: '1px solid var(--outline-variant)' }}>
            <div><p className="text-xs muted">Normal</p><p className="mono text-[13px] font-medium">{ms(risk.baseline_ms)}</p></div>
            <div><p className="text-xs muted">Recent</p><p className="mono text-[13px] font-medium">{ms(risk.recent_ms)}</p></div>
            <div><p className="text-xs muted">Spikes (24h)</p><p className="mono text-[13px] font-medium">{risk.anomaly_count}</p></div>
          </div>
        </>
      )}

      <div className="inset" style={{ padding: 12 }}>
        <p className="text-xs font-medium muted mb-1">Next hour forecast</p>
        {fc?.ready ? (
          <p className="text-sm">
            <span style={{ color: TREND[fc.trend]?.color, fontWeight: 600 }}>{TREND[fc.trend]?.label ?? fc.trend}</span>
            {' '}({fc.change_percent > 0 ? '+' : ''}{fc.change_percent}%), predicted failure rate{' '}
            <span className="mono">{fc.predicted_fail_percent}%</span>
          </p>
        ) : (
          <p className="text-sm muted">Needs about 2 hours of data before a forecast can be made.</p>
        )}
      </div>
      <Link to={`/apis/${api.id}#insights`} className="text-xs text-brand-indigo hover:underline self-start">
        Open full analysis
      </Link>
    </article>
  )
}

export default function UserRisk() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  async function load() {
    try {
      const apis = (await listMyApis()).filter((a) => a.is_active)
      const rows = await Promise.all(apis.map(async (api) => {
        const [risk, fc] = await Promise.all([
          getAnomalies(api.id, 24).catch(() => null),
          getForecast(api.id).catch(() => null),
        ])
        return { api, risk, fc }
      }))
      // highest risk first, APIs still learning last
      rows.sort((a, b) => (b.risk?.ready ? b.risk.risk_score : -1) - (a.risk?.ready ? a.risk.risk_score : -1))
      setItems(rows)
      setError(null)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])

  const high = items.filter((i) => i.risk?.ready && i.risk.risk_level === 'high').length

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Risk</h1>
        <p className="text-[13px] muted">
          A statistical check of each API's recent behaviour compared with its own normal, plus a short trend forecast.
        </p>
      </div>
      {error && <p style={{ color: 'var(--err-fg)' }}>{error}</p>}
      {loading && <p className="muted">Analysing your APIs...</p>}
      {!loading && items.length === 0 && !error && <p className="muted">No active APIs to analyse yet.</p>}
      {high > 0 && <p className="banner banner-warn">{high} API{high > 1 ? 's are' : ' is'} at high risk right now.</p>}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
        {items.map((it, i) => <RiskCard key={it.api.id} item={it} accent={['indigo', 'pink', 'teal', 'amber'][i % 4]} />)}
      </section>
    </>
  )
}
