// PREVIEW page: the ML training pipeline (Phase 9) is not built yet,
// so every number here is sample data. Replace with real endpoints later.
const SAMPLE_MODELS = [
  { name: 'failure-classifier-v1', precision: '94.2%', recall: '91.8%', auc: '0.964', drift: 0.032, state: 'ok' },
  { name: 'latency-forecaster-v1', precision: '92.5%', recall: '89.4%', auc: '0.941', drift: 0.088, state: 'watch' },
  { name: 'anomaly-detector-v1', precision: '90.1%', recall: '93.0%', auc: '0.952', drift: 0.021, state: 'ok' },
]

function Metric({ label, value, note, accent }) {
  return (
    <article className={`card card-${accent} flex flex-col gap-1`}>
      <span className="text-xs font-medium muted">{label}</span>
      <span className="mono text-2xl font-semibold">{value}</span>
      <span className="text-xs muted">{note}</span>
    </article>
  )
}

export default function AdminMl() {
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">ML Health &amp; Forecasting Models</h1>
          <p className="text-[13px] muted">Monitor precision, recall, ROC-AUC, data drift, and trigger model retraining.</p>
        </div>
        <button className="btn-primary" disabled title="Available once the ML pipeline is built">Retrain models</button>
      </div>

      <div className="banner banner-warn">
        <span className="material-symbols-outlined" style={{ color: 'var(--accent)' }}>info</span>
        <p className="text-sm">
          <b>Preview with sample values.</b> The training pipeline is not connected yet. The risk and forecast
          you see on API pages today use statistical methods (median / MAD and linear trend).
        </p>
      </div>

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Metric label="Precision" value="94.2%" note="Target ≥ 90%" accent="indigo" />
        <Metric label="Recall" value="91.8%" note="Target ≥ 90%" accent="pink" />
        <Metric label="ROC-AUC" value="0.964" note="failure-classifier-v1" accent="teal" />
        <Metric label="Feature drift (PSI)" value="0.032" note="Healthy, threshold < 0.10" accent="amber" />
      </section>

      <article className="card card-indigo overflow-hidden" style={{ padding: 0 }}>
        <header className="p-4" style={{ borderBottom: '1px solid var(--outline-variant)' }}>
          <h2 className="font-semibold">Deployed models</h2>
        </header>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Model</th><th>Precision</th><th>Recall</th><th>AUC</th><th>Drift</th></tr></thead>
            <tbody>
              {SAMPLE_MODELS.map((m) => (
                <tr key={m.name}>
                  <td className="mono text-xs font-medium">{m.name}</td>
                  <td className="mono text-xs">{m.precision}</td>
                  <td className="mono text-xs">{m.recall}</td>
                  <td className="mono text-xs">{m.auc}</td>
                  <td>
                    <span className={`pill ${m.state === 'ok' ? 'pill-ok' : 'pill-warn'}`}>
                      {m.state === 'ok' ? 'Low' : 'Watch'} ({m.drift})
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </>
  )
}
