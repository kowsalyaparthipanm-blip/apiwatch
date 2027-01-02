import { useEffect, useState } from 'react'
import { getAttention } from '../lib/api'

export default function AttentionCard() {
  const [items, setItems] = useState(null)
  useEffect(() => { getAttention().then(setItems).catch(() => {}) }, [])
  if (!items?.length) return null
  return (
    <article className="card card-pink flex flex-col gap-2" style={{ padding: 20 }}>
      <h2 className="font-semibold">Needs attention</h2>
      {items.map((x, i) => (
        <div key={i} className="flex items-center gap-2 text-sm">
          <span className={`pill pill-${x.level}`}>{x.level === 'err' ? 'Down' : 'Check'}</span>{x.text}
        </div>
      ))}
    </article>
  )
}
