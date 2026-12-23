import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { dismissOnboarding, getOnboarding } from '../lib/api'

// Getting-started checklist. It hides itself when everything is done or the user closes it.
export default function OnboardingCard() {
  const [data, setData] = useState(null)

  useEffect(() => {
    getOnboarding().then(setData).catch(() => {})
  }, [])
  if (!data || data.dismissed || data.complete) return null

  const done = data.steps.filter((s) => s.done).length

  async function close() {
    setData({ ...data, dismissed: true })
    try { await dismissOnboarding() } catch { /* shown again next time */ }
  }

  return (
    <section className="card card-amber flex flex-col gap-3" style={{ padding: 24 }}>
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Get started</h2>
          <p className="text-xs muted mt-1">{done} of {data.steps.length} done</p>
        </div>
        <button className="btn-sm" onClick={close} aria-label="Hide the getting started list">Hide</button>
      </header>
      <ul className="flex flex-col gap-2">
        {data.steps.map((s) => (
          <li key={s.key} className="inset flex items-center justify-between gap-3" style={{ padding: 12 }}>
            <span className="flex items-center gap-3 min-w-0">
              <span className="material-symbols-outlined shrink-0"
                style={{ fontSize: 20, color: s.done ? 'var(--ok-fg)' : 'var(--outline)' }}>
                {s.done ? 'check_circle' : 'radio_button_unchecked'}
              </span>
              <span className={`text-sm ${s.done ? 'muted' : 'font-medium'}`} style={s.done ? { textDecoration: 'line-through' } : undefined}>
                {s.title}{s.optional ? ' (optional)' : ''}
              </span>
            </span>
            {!s.done && <Link to={s.link} className="btn-sm">Start</Link>}
          </li>
        ))}
      </ul>
    </section>
  )
}
