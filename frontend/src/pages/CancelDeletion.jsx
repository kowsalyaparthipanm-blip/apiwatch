import { useState } from 'react'
import { cancelByLink } from '../lib/api'

export default function CancelDeletion() {
  const [link] = useState(() => window.location.hash.match(/^#([0-9]+)\.([0-9a-f]{64})$/))
  const [note, setNote] = useState(link ? '' : 'This link is not valid.')

  const keep = () => cancelByLink({ id: Number(link[1]), sig: link[2] })
    .then(() => setNote('Done. Your account will not be deleted.'))
    .catch((e) => setNote(e.message))

  return (
    <main className="flex flex-col items-center gap-4" style={{ padding: 48 }}>
      <h1 className="text-2xl font-bold">Keep your account</h1>
      {link && !note && <button type="button" className="btn-primary" onClick={keep}>Cancel the deletion</button>}
      {note && <p role="status">{note}</p>}
    </main>
  )
}
