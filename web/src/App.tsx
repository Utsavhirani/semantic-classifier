import { useEffect, useState } from 'react'

type Health = { status: string; version: string; embed_model: string }

export default function App() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setHealth)
      .catch((e: Error) => setError(e.message))
  }, [])

  return (
    <main>
      <h1>Semantic Classifier Workbench</h1>
      {health && (
        <p>
          API: {health.status} · v{health.version} · {health.embed_model}
        </p>
      )}
      {error && <p>API unreachable: {error}</p>}
      {!health && !error && <p>Connecting to API…</p>}
    </main>
  )
}
