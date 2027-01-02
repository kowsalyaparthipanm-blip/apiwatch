import { useEffect, useState } from 'react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { getSharedDetail, prettyError } from '../lib/api'

export default function SharedDetail({ ownerId, apiId, name }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setData(null)
    getSharedDetail(ownerId, apiId).then((d) => live && setData(d)).catch((e) => live && setError(prettyError(e)))
    return () => { live = false }
  }, [ownerId, apiId])

  if (!data) return <p className="text-sm muted">{error || 'Loading…'}</p>
  const at = (t) => new Date(t).toLocaleString()
  return (
    <div className="inset flex flex-col gap-2" style={{ padding: 12 }}>
      <b className="text-sm">{name}: response time, last 24 hours (ms)</b>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={data.points}>
          <XAxis dataKey="time" tickFormatter={(t) => new Date(t).getHours() + ':00'} fontSize={11} />
          <YAxis fontSize={11} width={40} />
          <Tooltip labelFormatter={at} />
          <Line dataKey="ms" stroke="var(--info-fg)" dot={false} />
        </LineChart>
      </ResponsiveContainer>
      <span className="label">Recent incidents</span>
      {data.incidents.length === 0 && <span className="text-sm muted">None</span>}
      {data.incidents.map((i, n) => (
        <span key={n} className="text-xs">{at(i.started_at)} → {i.resolved_at ? at(i.resolved_at) : 'open'}</span>
      ))}
    </div>
  )
}
