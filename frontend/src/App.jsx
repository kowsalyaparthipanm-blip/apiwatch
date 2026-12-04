import { useEffect, useState } from 'react'

const API = 'http://localhost:8000'

export default function App() {
  const [apis, setApis] = useState([])
  const [error, setError] = useState(null)

  useEffect(() => {
    fetch(`${API}/apis`)
      .then((r) => r.json())
      .then(setApis)
      .catch((e) => setError(e.message))
  }, [])

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <h1 className="text-3xl font-bold mb-6">APIWatch Dashboard</h1>
      {error && <p className="text-red-600">Error: {error}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {apis.map((a) => (
          <div key={a.id} className="bg-white rounded-xl shadow p-4">
            <h2 className="font-semibold text-lg">{a.name}</h2>
            <p className="text-sm text-gray-500 break-all">{a.url}</p>
          </div>
        ))}
      </div>
    </div>
  )
}