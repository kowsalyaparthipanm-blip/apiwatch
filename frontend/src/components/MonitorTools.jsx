import { useEffect, useState } from 'react'
import { LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import { apiFetch, bulkAction, setBulkGroup, getCompare, importMonitors, prettyError } from '../lib/api'

const COLORS = ['var(--info-fg)', 'var(--ok-fg)', 'var(--warn-fg)', 'var(--err-fg)']

// name,url,method,interval_seconds with optional quotes
const parseCsv = (text) => text.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
  const cells = (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || [])
    .map((c) => c.replace(/,$/, '').trim().replace(/^"|"$/g, '').replace(/""/g, '"'))
  const [name = '', url = '', method = '', interval = ''] = cells
  return { name, url, method: method.toUpperCase(), interval_seconds: interval }
}).filter((r, i) => !(i === 0 && r.url.toLowerCase() === 'url'))

export default function MonitorTools({ onChanged }) {
  const [apis, setApis] = useState([])
  const [picked, setPicked] = useState([])
  const [group, setGroup] = useState('')
  const [span, setSpan] = useState('24h')
  const [series, setSeries] = useState(null)
  const [rows, setRows] = useState([])
  const [note, setNote] = useState('')
  const [sure, setSure] = useState(false)
  const bulk = (action) => run(async () => {
    await bulkAction(picked, action)
    setSure(false)
    if (action === 'delete') { setPicked([]); setSeries(null) }
    setNote('Done.')
    changed()
  })

  const load = () => apiFetch('/apis').then((r) => r.json()).then((d) => Array.isArray(d) && setApis(d)).catch(() => {})
  useEffect(() => { load() }, [])

  async function run(job) {
    setNote('')
    try { await job() } catch (e) { setNote(prettyError(e)) }
  }
  const changed = () => { load(); onChanged && onChanged() }
  const toggle = (id) => setSure(false) || setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])

  const points = {}
  series?.forEach((s) => s.points.forEach((p) => { points[p.t] = { ...points[p.t], t: p.t, [s.id]: p.ms } }))
  const chart = Object.values(points).sort((x, y) => x.t.localeCompare(y.t))

  return (
    <details className="card card-indigo" style={{ padding: 20 }}>
      <summary className="font-semibold cursor-pointer">Group, compare and import</summary>
      <div className="flex flex-col gap-3" style={{ marginTop: 12 }}>
        <div className="flex flex-wrap gap-3">
          {apis.map((a) => (
            <label key={a.id} className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} />{a.name}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-sm" disabled={!picked.length} onClick={() => bulk('pause')}>Pause</button>
          <button type="button" className="btn-sm" disabled={!picked.length} onClick={() => bulk('resume')}>Resume</button>
          <button type="button" className="btn-sm btn-sm-danger" disabled={!picked.length}
            onClick={() => (sure ? bulk('delete') : setSure(true))}>
            {sure ? `Confirm delete ${picked.length} (history is lost)` : 'Delete'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="field" style={{ width: 160 }} maxLength={40} placeholder="Group name" aria-label="Group name"
            value={group} onChange={(e) => setGroup(e.target.value)} />
          <button type="button" className="btn-sm" disabled={!picked.length}
            onClick={() => run(async () => { await setBulkGroup(picked, group); setNote('Group saved.'); changed() })}>Set group</button>
          <select className="field" style={{ width: 100 }} aria-label="Range" value={span} onChange={(e) => setSpan(e.target.value)}>
            {['24h', '7d', '30d', '90d'].map((s) => <option key={s}>{s}</option>)}
          </select>
          <button type="button" className="btn-sm" disabled={!picked.length || picked.length > 4}
            onClick={() => run(async () => setSeries(await getCompare(picked, span)))}>Compare (up to 4)</button>
        </div>
        {series && (
          <>
            <p className="text-sm">{series.map((s) => `${s.name}: ${s.uptime == null ? 'no data' : `${s.uptime}%`}`).join(' · ')}</p>
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={chart}>
                <XAxis dataKey="t" tickFormatter={(t) => t.slice(5, 13)} fontSize={11} />
                <YAxis unit="ms" fontSize={11} />
                <Tooltip /><Legend />
                {series.map((s, i) => <Line key={s.id} dataKey={s.id} name={s.name} stroke={COLORS[i]} dot={false} />)}
              </LineChart>
            </ResponsiveContainer>
          </>
        )}
        <label className="flex flex-col gap-1">
          <span className="label">Import CSV: name,url,method,interval_seconds (up to 50 rows)</span>
          <input type="file" accept=".csv,text/csv"
            onChange={(e) => e.target.files[0]?.text().then((t) => setRows(parseCsv(t).slice(0, 50)))} />
        </label>
        {rows.length > 0 && (
          <>
            <div style={{ overflow: 'auto', maxHeight: 200 }}>
              <table className="tbl"><tbody>
                {rows.map((r, i) => <tr key={i}><td>{i + 1}</td><td>{r.name}</td><td className="mono">{r.url}</td></tr>)}
              </tbody></table>
            </div>
            <button type="button" className="btn-primary self-start" onClick={() => run(async () => {
              const result = await importMonitors(rows)
              const failed = result.filter((r) => !r.ok)
              setNote(`${result.length - failed.length} added. ${failed.map((f) => `Row ${f.row}: ${f.error}`).join('; ')}`)
              setRows([])
              changed()
            })}>Import {rows.length} rows</button>
          </>
        )}
        {note && <p className="text-sm" role="status">{note}</p>}
      </div>
    </details>
  )
}
