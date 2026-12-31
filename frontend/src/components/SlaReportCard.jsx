import { useState } from 'react'
import { getSlaPdf } from '../lib/api'

const lastMonth = () => {
  const d = new Date()
  d.setUTCDate(0)
  return d.toISOString().slice(0, 7)
}

export default function SlaReportCard() {
  const [month, setMonth] = useState(lastMonth)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function download() {
    setError('')
    setBusy(true)
    try {
      const res = await getSlaPdf(month)
      if (!res.ok) throw new Error(res.status === 429 ? 'Please wait a few minutes and try again.' : 'Could not create the report.')
      const url = URL.createObjectURL(await res.blob())
      Object.assign(document.createElement('a'), { href: url, download: `sla-${month}.pdf` }).click()
      URL.revokeObjectURL(url)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <article className="card card-indigo flex flex-col gap-3" style={{ padding: 24 }}>
      <h2 className="font-semibold">Monthly SLA report</h2>
      <div className="flex flex-wrap items-center gap-3">
        <input type="month" className="field" style={{ width: 180 }} aria-label="Month" value={month}
          onChange={(e) => setMonth(e.target.value)} />
        <button type="button" className="btn-primary" disabled={!month || busy} onClick={download}>Download PDF</button>
      </div>
      {error && <p className="text-sm" style={{ color: 'var(--err-fg)' }}>{error}</p>}
    </article>
  )
}
