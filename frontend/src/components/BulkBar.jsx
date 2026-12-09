// Shown above a table when rows are selected. `actions` = [{ label, tone, onClick }]
export default function BulkBar({ count, actions, onClear }) {
  if (count === 0) return null
  return (
    <div className="card card-indigo flex flex-wrap items-center gap-3" style={{ padding: 12 }}>
      <span className="text-sm font-medium">{count} selected</span>
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button key={a.label} onClick={a.onClick} className={`btn-sm ${a.tone || ''}`}>{a.label}</button>
        ))}
      </div>
      <button onClick={onClear} className="ml-auto text-xs muted hover:underline">Clear selection</button>
    </div>
  )
}
