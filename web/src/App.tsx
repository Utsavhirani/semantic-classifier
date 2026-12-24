import { lazy, Suspense, useCallback, useEffect, useMemo } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { ProjectSwitcher } from './components/ProjectSwitcher'
import { ErrorBoundary, ProblemNote, Toaster } from './components/ui'
import { toggleTheme, useTheme } from './lib/theme'
import { emptyLeaves, trainingKey } from './lib/tree'
import { DraftPage } from './pages/DraftPage'
import { ExamplesPage } from './pages/ExamplesPage'
import { PlaygroundPage } from './pages/PlaygroundPage'
import { ProjectPage } from './pages/ProjectPage'
import { ProjectsPage } from './pages/ProjectsPage'
import { RunsPage } from './pages/RunsPage'
import { TreePage } from './pages/TreePage'
import './store/library'
import { startBlank, useStore } from './store/project'
import { useToast } from './store/toast'

// The chart library is only needed here.
const EvalsPage = lazy(() => import('./pages/EvalsPage').then((m) => ({ default: m.EvalsPage })))

const TABS = [
  { to: '/projects', name: 'Projects' },
  { to: '/tree', name: 'Tree' },
  { to: '/examples', name: 'Messages' },
  { to: '/draft', name: 'Draft with AI' },
  { to: '/playground', name: 'Playground' },
  { to: '/evals', name: 'Evals' },
  { to: '/runs', name: 'Runs' },
  { to: '/project', name: 'Settings' },
]

export default function App() {
  const project = useStore((s) => s.project)
  const loadError = useStore((s) => s.loadError)
  const saveFailed = useStore((s) => s.saveFailed)
  const load = useStore((s) => s.load)
  const projectId = useStore((s) => s.projectId)
  const loaded = useStore((s) => s.loaded)
  const { pathname } = useLocation()
  useUndoShortcut()

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const tab = TABS.find((t) => t.to === pathname)
    document.title = tab ? `${tab.name} - Semantic Classifier` : 'Semantic Classifier'
    window.scrollTo(0, 0)
    document
      .querySelector('nav [aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [pathname])

  return (
    <div className="lg:grid lg:min-h-screen lg:grid-cols-[13.25rem_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-accent px-4 py-2 font-semibold text-on-accent focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Sidebar />
      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 px-4 py-5 outline-none sm:px-6 lg:px-8 lg:py-6"
      >
        <div className="mx-auto max-w-[92rem]">
          {saveFailed && (
            <div className="mb-5">
              <ProblemNote
                problem={{
                  message: 'This browser couldn’t save your changes.',
                  problems: ['Download your projects before closing this tab.'],
                }}
              />
            </div>
          )}
          {loaded && (!project || pathname === '/projects') ? (
            <ErrorBoundary key="projects">
              <ProjectsPage />
            </ErrorBoundary>
          ) : project ? (
            <ErrorBoundary key={`${projectId}:${pathname}`}>
              <Suspense fallback={<p className="text-quiet">Loading…</p>}>
                <Routes>
                  <Route path="/tree" element={<TreePage />} />
                  <Route path="/examples" element={<ExamplesPage />} />
                  <Route path="/draft" element={<DraftPage />} />
                  <Route path="/playground" element={<PlaygroundPage />} />
                  <Route path="/evals" element={<EvalsPage />} />
                  <Route path="/runs" element={<RunsPage />} />
                  <Route path="/project" element={<ProjectPage />} />
                  <Route path="*" element={<Navigate to="/playground" replace />} />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          ) : loadError ? (
            <ProblemNote
              problem={loadError}
              onRetry={() => void load()}
              action={
                <button type="button" className="btn" onClick={() => startBlank()}>
                  Start blank
                </button>
              }
            />
          ) : (
            <p className="text-quiet">Loading your project…</p>
          )}
        </div>
      </main>
      <Toaster />
    </div>
  )
}

function Sidebar() {
  const project = useStore((s) => s.project)
  return (
    <header className="border-line bg-side max-lg:border-b lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:gap-5 lg:overflow-y-auto lg:border-r lg:px-3.5 lg:py-5">
      <div className="flex items-center gap-2.5 px-4 pt-3 lg:px-2 lg:pt-0">
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-6 shrink-0 text-accent"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <path d="M3 12h5c4 0 3-7 8-7h2M8 12c4 0 3 7 8 7h2" />
          <circle cx="20" cy="5" r="1.5" fill="currentColor" />
          <circle cx="20" cy="19" r="1.5" fill="currentColor" />
        </svg>
        <strong className="flex-1 leading-tight font-semibold max-sm:sr-only">
          Semantic Classifier
        </strong>
        {project && (
          <div className="min-w-0 flex-1 lg:hidden">
            <ProjectSwitcher />
          </div>
        )}
        <div className="flex gap-1.5 lg:hidden">
          {project && <UndoButton />}
          <ThemeButton />
        </div>
      </div>
      <nav
        aria-label="Pages"
        className="flex gap-0.5 overflow-x-auto px-2 py-2 lg:flex-col lg:overflow-visible lg:p-0"
      >
        {TABS.filter((t) => project || t.to === '/projects').map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) =>
              `flex min-h-10 shrink-0 items-center rounded-lg px-2.5 max-lg:min-h-11 max-sm:px-1.5 max-sm:text-sm ${
                isActive
                  ? 'bg-raised font-semibold ring-1 ring-line ring-inset'
                  : 'font-medium text-quiet hover:bg-line/50 hover:text-ink'
              }`
            }
          >
            {t.name}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto hidden flex-col gap-3 lg:flex">
        {project && (
          <div className="space-y-1">
            <ProjectSwitcher />
            <Status />
          </div>
        )}
        <div className="flex gap-2">
          {project && <UndoButton />}
          <ThemeButton />
        </div>
      </div>
    </header>
  )
}

function Status() {
  const { nodes, examples, embedder } = useStore((s) => s.project)!
  const trainedKey = useStore((s) => s.trainedKey)
  const { key, empty } = useMemo(() => {
    const project = { name: '', test_set: [], nodes, examples, embedder }
    return { key: trainingKey(project), empty: emptyLeaves(project).length }
  }, [nodes, examples, embedder])
  return (
    <div className="min-w-0 px-2">
      <p role="status" className="text-[13px] text-quiet">
        {empty ? (
          <Link className="link" to="/examples">
            {empty} {empty === 1 ? 'label needs' : 'labels need'} messages
          </Link>
        ) : trainedKey === key ? (
          `Trained on ${examples.length} messages`
        ) : trainedKey ? (
          'Changed. Retrains when next used'
        ) : (
          `${examples.length} messages. Trains when first used`
        )}
      </p>
    </div>
  )
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.matches('textarea, select, input:not([type=range], [type=checkbox], [type=radio])')

function useUndo() {
  const undo = useStore((s) => s.undo)
  const show = useToast((s) => s.show)
  return useCallback(() => {
    const label = undo()
    if (label) show(`Undone: ${label.charAt(0).toLowerCase()}${label.slice(1)}`)
  }, [undo, show])
}

/** Ctrl+Z anywhere except in a text box, which has its own undo. */
function useUndoShortcut() {
  const undo = useUndo()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return
      if (typing(e.target)) return
      e.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo])
}

function UndoButton() {
  const last = useStore((s) => s.history[s.history.length - 1])
  const undo = useUndo()
  return (
    <button
      type="button"
      className="btn lg:flex-1"
      disabled={!last}
      title={last ? `Undo: ${last.label} (Ctrl+Z)` : 'Nothing to undo'}
      onClick={undo}
    >
      Undo
    </button>
  )
}

function ThemeButton() {
  const dark = useTheme() === 'dark'
  const name = dark ? 'Switch to light theme' : 'Switch to dark theme'
  return (
    <button
      type="button"
      className="btn w-10 px-0! max-lg:w-11"
      aria-label={name}
      title={name}
      onClick={toggleTheme}
    >
      <svg
        aria-hidden
        viewBox="0 0 20 20"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {dark ? (
          <>
            <circle cx="10" cy="10" r="3.5" />
            <path d="M10 2v1.5M10 16.5V18M2 10h1.5M16.5 10H18M4.3 4.3l1.1 1.1M14.6 14.6l1.1 1.1M4.3 15.7l1.1-1.1M14.6 5.4l1.1-1.1" />
          </>
        ) : (
          <path d="M16.5 11.8A7 7 0 0 1 8.2 3.5a7 7 0 1 0 8.3 8.3Z" />
        )}
      </svg>
    </button>
  )
}
