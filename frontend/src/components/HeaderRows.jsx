const MAX_ROWS = 20

// Editable list of header name / value pairs
export default function HeaderRows({ rows, onChange, disabled, max = MAX_ROWS }) {
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-12 gap-2">
          <input className="field mono col-span-5" placeholder="Header name" autoComplete="off" maxLength={64}
            disabled={disabled} value={r.name} onChange={(e) => set(i, 'name', e.target.value)}
            aria-label={`Header ${i + 1} name`} />
          <input className="field mono col-span-6" placeholder="Value" autoComplete="off" maxLength={2000}
            disabled={disabled} value={r.value} onChange={(e) => set(i, 'value', e.target.value)}
            aria-label={`Header ${i + 1} value`} />
          <button type="button" className="btn-sm btn-sm-danger col-span-1 justify-center" disabled={disabled}
            aria-label={`Remove header ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>x</button>
        </div>
      ))}
      <button type="button" className="btn-sm self-start" disabled={disabled || rows.length >= max}
        onClick={() => onChange([...rows, { name: '', value: '' }])}>Add header</button>
    </div>
  )
}
