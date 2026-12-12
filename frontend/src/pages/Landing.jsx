import { Link } from 'react-router-dom'
import ThemeToggle from '../components/ThemeToggle'

const FEATURES = [
  { icon: 'speed', accent: 'indigo', color: '#4f46e5', title: 'Real-Time Monitoring',
    text: 'Millisecond latency tracking, HTTP status breakdown, and configurable check intervals from 10 seconds.' },
  { icon: 'psychology', accent: 'pink', color: '#db2777', title: 'Risk & Forecasting',
    text: 'Anomaly detection and a next-hour trend forecast flag a degrading API before your users notice.' },
  { icon: 'notifications_active', accent: 'teal', color: '#0d9488', title: 'Instant Email Alerts',
    text: 'Set down or slow rules per API. Get an email when an incident opens and again when it recovers.' },
  { icon: 'insights', accent: 'amber', color: '#d97706', title: 'Performance Analytics',
    text: 'Uptime trends, P95 / P99 latency, error breakdowns, and incident history for every endpoint.' },
]

const STEPS = [
  { n: '1', title: 'Add your API', text: 'Paste a URL, pick an interval, and start monitoring within seconds.' },
  { n: '2', title: 'We keep checking', text: 'Every check is stored, so you can see latency and uptime over time.' },
  { n: '3', title: 'Act early', text: 'Risk scores and forecasts show what is degrading. Alerts reach your inbox.' },
]

const ROWS = [
  { name: 'Authentication API', meta: '48ms · 99.99%', pill: 'pill-ok', label: '12% Low' },
  { name: 'User Service API', meta: '184ms · 99.12%', pill: 'pill-warn', label: '62% Med' },
]

function PreviewCard() {
  return (
    <div className="card card-indigo flex flex-col gap-4" style={{ padding: 24, boxShadow: 'var(--shadow-md)' }}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined" style={{ fontSize: 20, color: '#7c3aed' }}>neurology</span>
          <span className="font-semibold text-sm">Failure forecast</span>
        </div>
        <span className="pill pill-err">High Risk</span>
      </div>

      <div className="inset">
        <div className="flex items-center justify-between mb-3">
          <span className="mono text-xs muted">POST /v2/payments/charge</span>
          <span className="mono text-xs" style={{ color: 'var(--err-fg)' }}>85% failure risk</span>
        </div>
        <svg viewBox="0 0 300 90" className="w-full" role="img" aria-label="Latency rising into a forecast">
          <polyline points="0,70 30,66 60,68 90,60 120,58 150,50 180,44" fill="none" stroke="#4f46e5" strokeWidth="2.5" strokeLinejoin="round" />
          <polyline points="180,44 210,34 240,22 270,14 300,8" fill="none" stroke="#d97706" strokeWidth="2.5" strokeDasharray="5 5" strokeLinejoin="round" />
        </svg>
        <div className="flex items-center justify-between mt-2 mono text-xs muted">
          <span>14:00</span><span>14:30</span><span>15:00 (forecast)</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {ROWS.map((r) => (
          <div key={r.name} className="inset flex items-center justify-between" style={{ padding: 12 }}>
            <div>
              <p className="text-xs font-medium">{r.name}</p>
              <p className="mono text-xs muted">{r.meta}</p>
            </div>
            <span className={`pill ${r.pill}`}>{r.label}</span>
          </div>
        ))}
      </div>
      <p className="text-xs muted">Illustrative example, not live data.</p>
    </div>
  )
}

export default function Landing() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="brand-gradient sticky top-0 z-30 text-white shadow-sm">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <a href="#home" className="flex items-center gap-2">
            <span className="text-xl" aria-hidden="true">📡</span>
            <span className="text-lg font-semibold">APIWatch</span>
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold">
            <a href="#home" className="underline underline-offset-4">Home</a>
            <a href="#features" className="opacity-90 hover:underline underline-offset-4">Features</a>
            <a href="#how" className="opacity-90 hover:underline underline-offset-4">How it works</a>
            <Link to="/login" className="opacity-90 hover:underline underline-offset-4">Login</Link>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link to="/login?mode=signup" className="px-4 py-2 rounded-lg text-sm font-semibold shadow-sm"
              style={{ background: 'var(--surface)', color: 'var(--text)' }}>Register</Link>
          </div>
        </div>
      </header>

      <main id="home" className="flex-1">
        {/* hero */}
        <section className="max-w-7xl mx-auto px-6 py-16 md:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 flex flex-col gap-6">
              <span className="pill pill-plain self-start" style={{ padding: '6px 14px' }}>
                <span className="material-symbols-outlined" style={{ fontSize: 16, color: '#7c3aed' }}>auto_awesome</span>
                Uptime monitoring with risk detection and forecasting
              </span>
              <h1 className="text-4xl md:text-5xl font-bold tracking-tight leading-tight">
                Monitor Smarter. Predict Earlier.{' '}
                <span className="brand-gradient" style={{ WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
                  Prevent API Failures.
                </span>
              </h1>
              <p className="muted max-w-xl">
                APIWatch checks your HTTP endpoints on a schedule you choose, tracks response-time and uptime history,
                and uses anomaly detection and trend forecasting to flag problems before your customers do.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link to="/login?mode=signup" className="btn-primary" style={{ padding: '12px 24px' }}>
                  <span className="material-symbols-outlined" style={{ fontSize: 18 }}>rocket_launch</span>
                  Get Started
                </Link>
                <a href="#features" className="btn-ghost" style={{ padding: '12px 24px', background: 'var(--surface)', borderColor: 'var(--outline)' }}>
                  Explore Features
                </a>
              </div>
              <div className="grid grid-cols-3 gap-4 pt-6" style={{ borderTop: '1px solid var(--outline-variant)' }}>
                <div><p className="mono text-2xl font-semibold">10s</p><p className="text-xs muted">Fastest check interval</p></div>
                <div><p className="mono text-2xl font-semibold" style={{ color: '#7c3aed' }}>Email</p><p className="text-xs muted">Alerts on failure and recovery</p></div>
                <div><p className="mono text-2xl font-semibold" style={{ color: '#4f46e5' }}>Admin</p><p className="text-xs muted">Console with audit log</p></div>
              </div>
            </div>
            <div className="lg:col-span-6"><PreviewCard /></div>
          </div>
        </section>

        {/* features */}
        <section id="features" className="max-w-7xl mx-auto px-6 py-16" style={{ borderTop: '1px solid var(--outline-variant)', scrollMarginTop: 70 }}>
          <div className="max-w-2xl mb-10">
            <h2 className="text-3xl font-bold tracking-tight">Everything you need to watch your APIs</h2>
            <p className="muted mt-2">Uptime tracking, error diagnostics, and risk forecasting in one clean workspace.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
            {FEATURES.map((f) => (
              <article key={f.title} className={`card card-${f.accent} flex flex-col gap-3 h-full`} style={{ padding: 24 }}>
                <div className="w-10 h-10 rounded-lg flex items-center justify-center" style={{ background: 'var(--surface-elevated)', color: f.color }}>
                  <span className="material-symbols-outlined" style={{ fontSize: 20 }}>{f.icon}</span>
                </div>
                <h3 className="font-semibold">{f.title}</h3>
                <p className="text-sm muted">{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* how it works */}
        <section id="how" className="max-w-7xl mx-auto px-6 py-16" style={{ borderTop: '1px solid var(--outline-variant)', scrollMarginTop: 70 }}>
          <h2 className="text-3xl font-bold tracking-tight mb-10">How it works</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {STEPS.map((s) => (
              <div key={s.n} className="flex gap-4">
                <div className="brand-gradient w-10 h-10 shrink-0 rounded-full text-white flex items-center justify-center font-semibold">{s.n}</div>
                <div>
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="text-sm muted mt-1">{s.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* audience */}
        <section id="about" className="max-w-7xl mx-auto px-6 py-16" style={{ borderTop: '1px solid var(--outline-variant)', scrollMarginTop: 70 }}>
          <div className="card card-indigo grid grid-cols-1 md:grid-cols-12 gap-6 items-center" style={{ padding: 32 }}>
            <div className="md:col-span-8">
              <h2 className="text-2xl font-bold tracking-tight">Built for developers and platform admins</h2>
              <p className="muted mt-2">
                Developers add and watch their own endpoints. Administrators get a separate console to manage users and
                quotas, review incidents and reports, and follow every change in the audit log.
              </p>
            </div>
            <div className="md:col-span-4 flex flex-wrap md:justify-end gap-3">
              <Link to="/login?mode=signup" className="btn-primary">Create an account</Link>
              <Link to="/login" className="btn-ghost">Log in</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="px-6 py-6" style={{ borderTop: '1px solid var(--outline-variant)', background: 'var(--surface)' }}>
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs muted">
          <span>📡 APIWatch · API monitoring and predictive analytics</span>
          <span>Light and dark mode supported</span>
        </div>
      </footer>
    </div>
  )
}
