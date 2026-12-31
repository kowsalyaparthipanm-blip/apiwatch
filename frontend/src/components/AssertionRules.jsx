const OPS = ['==', '!=', '>', '>=', '<', '<=', 'exists', 'contains']
const MAX = 5

const isJson = (s) => { try { JSON.parse(s); return true } catch { return false } }

// Saved value -> input text. A string such as "200" keeps its quotes so it stays a string.
export const ruleRows = (rules) => (rules || []).map((r) => ({
  path: r.path,
  op: r.op,
  value: r.op === 'exists' ? '' : typeof r.value === 'string' && !isJson(r.value) ? r.value : JSON.stringify(r.value),
}))

export default function AssertionRules({ rows, onChange }) {
  const edit = (i, k) => (e) => onChange(rows.map((r, n) => (n === i ? { ...r, [k]: e.target.value } : r)))
  return (
    <div className="flex flex-col gap-2">
      <span className="label">JSON rules (all must pass)</span>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input className="field mono" style={{ flex: '2 1 180px' }} maxLength={100} placeholder="$.status"
            aria-label={`Rule ${i + 1} path`} value={r.path} onChange={edit(i, 'path')} />
          <select className="field" style={{ width: 120 }} aria-label={`Rule ${i + 1} operator`}
            value={r.op} onChange={edit(i, 'op')}>
            {OPS.map((o) => <option key={o}>{o}</option>)}
          </select>
          {r.op !== 'exists' && (
            <input className="field mono" style={{ flex: '1 1 120px' }} maxLength={200} placeholder="ok"
              aria-label={`Rule ${i + 1} value`} value={r.value} onChange={edit(i, 'value')} />
          )}
          <button type="button" className="btn-sm btn-sm-danger"
            onClick={() => onChange(rows.filter((_, n) => n !== i))}>Remove</button>
        </div>
      ))}
      {rows.length < MAX && (
        <button type="button" className="btn-sm self-start"
          onClick={() => onChange([...rows, { path: '', op: '==', value: '' }])}>Add rule</button>
      )}
      <span className="text-xs muted">
        Paths use .name, [0] and .length, e.g. $.items.length &gt; 0. Put text in quotes if it looks like a
        number: "200". Not applied to HEAD requests.
      </span>
    </div>
  )
}
