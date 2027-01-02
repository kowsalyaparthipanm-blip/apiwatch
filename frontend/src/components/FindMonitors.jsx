import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getTagged, setTags, prettyError } from '../lib/api'

const KEY = 'apiwatch-saved-filters'
const EMPTY = { q: '', type: '', tag: '' }
const readSaved = () => {
  try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : [] } catch { return [] }
}

export default function FindMonitors() {
  const [list, setList] = useState([])
  const [f, setF] = useState(EMPTY)
  const [saved, setSaved] = useState(readSaved)
  const [picked, setPicked] = useState([])
  const [text, setText] = useState('')
  const [note, setNote] = useState('')

  const load = () => getTagged().then(setList).catch((e) => setNote(prettyError(e)))
  useEffect(() => { load() }, [])

  const keep = (next) => {
    setSaved(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode: keep for this visit */ }
  }
  const shown = list.filter((m) => m.name.toLowerCase().includes(f.q.toLowerCase())
    && (!f.type || m.type === f.type) && (!f.tag || m.tags.includes(f.tag)))
  const allTags = [...new Set(list.flatMap((m) => m.tags))].sort()
  const chosen = picked.filter((id) => shown.some((m) => m.id === id))

  async function apply() {
    setNote('')
    try { await setTags(chosen, text.split(',')); setText(''); await load() } catch (e) { setNote(prettyError(e)) }
  }
  const select = (k, options, label) => (
    <select className="field" style={{ width: 140 }} aria-label={label} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  )

  return (
    <details className="card card-teal" style={{ padding: 20 }}>
      <summary className="font-semibold cursor-pointer">Find and tag monitors</summary>
      <div className="flex flex-col gap-3" style={{ marginTop: 12 }}>
        <div className="flex flex-wrap items-center gap-2">
          <input className="field" style={{ width: 200 }} placeholder="Search name" aria-label="Search name"
            value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          {select('type', ['http', 'heartbeat', 'tcp', 'dns'], 'All types')}
          {select('tag', allTags, 'All tags')}
          <button type="button" className="btn-sm" disabled={!f.q && !f.type && !f.tag}
            onClick={() => keep([...saved.slice(-4), f])}>Save filter</button>
        </div>
        {saved.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {saved.map((s, i) => (
              <span key={i} className="flex gap-1">
                <button type="button" className="chip" onClick={() => setF(s)}>{[s.q, s.type, s.tag].filter(Boolean).join(' · ')}</button>
                <button type="button" className="btn-sm" aria-label="Delete saved filter" onClick={() => keep(saved.filter((_, n) => n !== i))}>×</button>
              </span>
            ))}
          </div>
        )}
        {shown.map((m) => (
          <div key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
            <input type="checkbox" aria-label={`Select ${m.name}`} checked={picked.includes(m.id)}
              onChange={() => setPicked(picked.includes(m.id) ? picked.filter((x) => x !== m.id) : [...picked, m.id])} />
            <Link to={`/apis/${m.id}`} className="font-medium hover:underline">{m.name}</Link>
            <span className="muted">{m.type}{m.group && ` · ${m.group}`}</span>
            {m.tags.map((t) => <span key={t} className="pill pill-plain">{t}</span>)}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <input className="field" style={{ width: 240 }} placeholder="Tags, comma separated (max 5)" aria-label="Tags"
            value={text} onChange={(e) => setText(e.target.value)} />
          <button type="button" className="btn-sm" disabled={!chosen.length} onClick={apply}>Set tags on {chosen.length}</button>
        </div>
        {note && <p className="text-sm" role="status">{note}</p>}
      </div>
    </details>
  )
}
