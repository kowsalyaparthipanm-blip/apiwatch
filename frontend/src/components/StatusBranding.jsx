import { useEffect, useState } from 'react'
import { getBranding, saveBranding, uploadLogo, removeLogo, prettyError } from '../lib/api'

export default function StatusBranding({ publicKey }) {
  const [b, setB] = useState(null)
  const [note, setNote] = useState('')

  // publicKey changes when services are added to or removed from the page
  useEffect(() => { getBranding().then(setB).catch((e) => setNote(prettyError(e))) }, [publicKey])

  async function run(job, done) {
    setNote('')
    try { setB(await job()); setNote(done) } catch (e) { setNote(prettyError(e)) }
  }
  if (!b) return note ? <p className="text-sm">{note}</p> : null
  const save = () => run(() => saveBranding({
    footer: b.footer, days: b.days,
    descriptions: Object.fromEntries(b.apis.map((a) => [a.id, a.description])),
  }), 'Saved.')

  return (
    <article className="card card-amber flex flex-col gap-3" style={{ padding: 20 }}>
      <h2 className="font-semibold">Look of your status page</h2>
      <label className="flex flex-col gap-1">
        <span className="label">Logo (PNG, JPEG or WebP, up to 200 KB){b.has_logo ? ': uploaded' : ''}</span>
        <input type="file" accept="image/png,image/jpeg,image/webp"
          onChange={(e) => e.target.files[0] && run(() => uploadLogo(e.target.files[0]), 'Logo saved.')} />
      </label>
      {b.has_logo && <button type="button" className="btn-sm self-start" onClick={() => run(removeLogo, 'Logo removed.')}>Remove logo</button>}
      <label className="flex flex-col gap-1">
        <span className="label">Footer text</span>
        <input className="field" maxLength={200} value={b.footer} onChange={(e) => setB({ ...b, footer: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">History shown</span>
        <select className="field" style={{ width: 160 }} value={b.days} onChange={(e) => setB({ ...b, days: Number(e.target.value) })}>
          {[30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}
        </select>
      </label>
      {b.apis.map((a, i) => (
        <label key={a.id} className="flex flex-col gap-1">
          <span className="label">Public description: {a.name}</span>
          <input className="field" maxLength={200} value={a.description}
            onChange={(e) => setB({ ...b, apis: b.apis.map((x, n) => (n === i ? { ...x, description: e.target.value } : x)) })} />
        </label>
      ))}
      <button type="button" className="btn-primary self-start" onClick={save}>Save</button>
      {note && <p className="text-sm" role="status">{note}</p>}
    </article>
  )
}
