import { lazy, Suspense, useEffect, useMemo } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { ProblemNote } from './components/ui'
import { trainingKey } from './lib/tree'
import { ExamplesPage } from './pages/ExamplesPage'
import { PlaygroundPage } from './pages/PlaygroundPage'
import { ProjectPage } from './pages/ProjectPage'
import { RunsPage } from './pages/RunsPage'
import { TreePage } from './pages/TreePage'
import { useStore } from './store/project'
import { useRuns } from './store/runs'

// The chart library is only needed here.
const EvalsPage = lazy(() => import('./pages/EvalsPage').then((m) => ({ default: m.EvalsPage })))

const TABS = [
  { to: '/tree', name: 'Tree' },
  { to: '/examples', name: 'Messages' },
  { to: '/playground', name: 'Playground' },
  { to: '/evals', name: 'Evals' },
  { to: '/runs', name: 'Runs' },
  { to: '/project', name: 'Project' },
]

export default function App() {
  const project = useStore((s) => s.project)
  const loadError = useStore((s) => s.loadError)
  const saveFailed = useStore((s) => s.saveFailed)
  const load = useStore((s) => s.load)
  const startBlank = useStore((s) => s.startBlank)

  const loadRuns = useRuns((s) => s.load)

  useEffect(() => {
    void load()
    void loadRuns()
  }, [load, loadRuns])

  return (
    <div className="mx-auto max-w-[100rem] px-4 pb-10 sm:px-6">
      <header className="flex flex-wrap items-center gap-x-8 gap-y-2 py-4">
        <h1 className="font-sign text-2xl font-semibold">Semantic Classifier</h1>
        <nav aria-label="Pages" className="flex flex-wrap gap-1">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `rounded px-3 py-1.5 font-medium ${isActive ? 'bg-ink text-white' : 'hover:bg-white'}`
              }
            >
              {t.name}
            </NavLink>
          ))}
        </nav>
        {project && <TrainBar />}
      </header>
      {saveFailed && (
        <div className="mb-5">
          <ProblemNote
            problem={{
              message: 'This browser couldn’t save your project.',
              problems: ['Download it from the Project page before closing this tab.'],
            }}
          />
        </div>
      )}
      <main>
        {project ? (
          <Routes>
            <Route path="/tree" element={<TreePage />} />
            <Route path="/examples" element={<ExamplesPage />} />
            <Route path="/playground" element={<PlaygroundPage />} />
            <Route
              path="/evals"
              element={
                <Suspense fallback={<p className="text-quiet">Loading…</p>}>
                  <EvalsPage />
                </Suspense>
              }
            />
            <Route path="/runs" element={<RunsPage />} />
            <Route path="/project" element={<ProjectPage />} />
            <Route path="*" element={<Navigate to="/playground" replace />} />
          </Routes>
        ) : loadError ? (
          <ProblemNote
            problem={loadError}
            action={
              <div className="flex gap-3">
                <button type="button" className="btn btn-main" onClick={load}>
                  Try again
                </button>
                <button type="button" className="btn" onClick={startBlank}>
                  Start blank
                </button>
              </div>
            }
          />
        ) : (
          <p className="text-quiet">Loading your project…</p>
        )}
      </main>
    </div>
  )
}

function TrainBar() {
  const project = useStore((s) => s.project)!
  const { trainedKey, trainMs, training, trainError, train, undo, history } = useStore()
  const { nodes, examples, embedder } = project
  const current = useMemo(
    () => trainingKey({ name: '', test_set: [], nodes, examples, embedder }),
    [nodes, examples, embedder],
  )
  const fresh = trainedKey === current
  const last = history[history.length - 1]
  return (
    <>
      <div className="ml-auto flex flex-wrap items-center gap-3">
        <span role="status" className="text-quiet">
          {training
            ? 'Training…'
            : fresh
              ? `Trained${trainMs ? ` in ${(trainMs / 1000).toFixed(1)} s` : ''}`
              : trainedKey
                ? 'Changed since training'
                : 'Not trained yet'}
        </span>
        <button
          type="button"
          className="btn"
          disabled={!last}
          title={last && `Undo: ${last.label}`}
          onClick={undo}
        >
          Undo
        </button>
        <button
          type="button"
          className="btn btn-main"
          disabled={training || fresh}
          onClick={() => void train()}
        >
          Train
        </button>
      </div>
      {trainError && (
        <div className="basis-full">
          <ProblemNote problem={trainError} />
        </div>
      )}
    </>
  )
}
