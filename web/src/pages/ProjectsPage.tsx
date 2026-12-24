import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import type { Project } from '../api/types'
import { FileButton, ProblemNote } from '../components/ui'
import { downloadAll, downloadProject, when } from '../lib/format'
import { leafPaths, parseProjects } from '../lib/tree'
import { useDraft } from '../store/draft'
import { deleteProject } from '../store/library'
import {
  projectList,
  startBlank,
  toProblem,
  useStore,
  type Problem,
  type Saved,
} from '../store/project'
import { useToast } from '../store/toast'

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function ProjectsPage() {
  const { project, projectId, projects, unreadable } = useStore(
    useShallow(({ project, projectId, projects, unreadable }) => ({
      project,
      projectId,
      projects,
      unreadable,
    })),
  )
  const add = useStore((s) => s.add)
  const loadSample = useStore((s) => s.loadSample)
  const show = useToast((s) => s.show)
  const [error, setError] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const list = projectList({ project, projectId, projects })

  const openFiles = async (files: File[]) => {
    setError(null)
    const found: Project[] = []
    const problems: string[] = []
    for (const file of files)
      try {
        found.push(...parseProjects(await file.text()))
      } catch (e) {
        problems.push(`${file.name}: ${toProblem(e).message}`)
      }
    const names = add(found)
    if (names.length)
      show(names.length > 1 ? `Added ${names.length} projects` : `Opened ${names[0]}`)
    if (problems.length)
      setError({
        message: `Couldn’t open ${count(problems.length, 'file')}.`,
        problems,
      })
  }
  const addSample = async () => {
    setError(null)
    setBusy(true)
    try {
      show(`Added ${await loadSample()}`)
    } catch (e) {
      setError(toProblem(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="space-y-2">
        <h1 className="headline">Projects</h1>
        <p className="max-w-[70ch] text-quiet">
          Each project has its own messages, settings, runs and undo history. They are saved in this
          browser only, so download them to back them up.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <FileButton accept=".json" multiple onFiles={(files) => void openFiles(files)}>
          Open files
        </FileButton>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setError(null)
            show(`Added ${startBlank()}`)
          }}
        >
          New blank project
        </button>
        {project && (
          <Link className="btn" to="/draft" onClick={() => useDraft.getState().setMode('create')}>
            Draft one with AI
          </Link>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => void addSample()}>
          Add the sample
        </button>
        {list.length > 1 && (
          <button
            type="button"
            className="btn"
            onClick={() => downloadAll(list.map((p) => p.project))}
          >
            Download all
          </button>
        )}
      </div>
      {error && <ProblemNote problem={error} />}
      {unreadable.length > 0 && (
        <ProblemNote
          problem={{
            message: `${count(unreadable.length, 'saved project')} can’t be read by this version.`,
            problems: ['Nothing was deleted. You can download the raw data.'],
          }}
          action={
            <button
              type="button"
              className="btn"
              onClick={() =>
                downloadAll(unreadable.map((u) => (u.raw as Partial<Saved>).project ?? u.raw))
              }
            >
              Download the raw data
            </button>
          }
        />
      )}
      {list.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {list.map((p) => (
            <Row key={p.id} saved={p} isOpen={p.id === projectId} />
          ))}
        </ul>
      ) : (
        <p className="sheet">No projects. Open a file, or start with a blank one or the sample.</p>
      )}
    </div>
  )
}

function Row({ saved, isOpen }: { saved: Saved; isOpen: boolean }) {
  const { id, project, at } = saved
  const { open, add, rename } = useStore.getState()
  const show = useToast((s) => s.show)
  const navigate = useNavigate()
  const [doing, setDoing] = useState<'rename' | 'delete' | null>(null)
  const name = project.name || 'Untitled project'

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-56 flex-1">
          {doing === 'rename' ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const next = String(new FormData(e.currentTarget).get('name')).trim()
                if (next && next !== project.name) rename(id, next)
                setDoing(null)
              }}
            >
              <input
                autoFocus
                name="name"
                aria-label={`New name for ${name}`}
                className="field"
                defaultValue={project.name}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => e.key === 'Escape' && setDoing(null)}
              />
              <button className="btn btn-main">Save</button>
            </form>
          ) : (
            <p className="flex flex-wrap items-center gap-x-2 font-semibold">
              <span className="min-w-0 wrap-anywhere">{name}</span>
              {isOpen && (
                <span className="rounded bg-soft px-1.5 py-0.5 text-sm text-accent">Current</span>
              )}
            </p>
          )}
          <p className="text-sm text-quiet">
            {count(leafPaths(project).length, 'label')}, {project.examples.length} training and{' '}
            {project.test_set.length} test messages. Changed {when(at)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            className="btn"
            aria-label={`Open ${name}`}
            onClick={() => {
              open(id)
              void navigate('/tree')
            }}
          >
            Open
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            aria-label={`Rename ${name}`}
            onClick={() => setDoing('rename')}
          >
            Rename
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            aria-label={`Duplicate ${name}`}
            onClick={() => show(`Added ${add([project], { open: false })[0]}`)}
          >
            Duplicate
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            aria-label={`Download ${name}`}
            onClick={() => downloadProject(project)}
          >
            Download
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            aria-label={`Delete ${name}`}
            onClick={() => setDoing('delete')}
          >
            Delete
          </button>
        </div>
      </div>
      {doing === 'delete' && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 font-medium wrap-anywhere">Delete “{name}” and its saved runs?</p>
          <button
            autoFocus
            type="button"
            className="btn"
            onClick={() => {
              setDoing(null)
              void deleteProject(id)
            }}
          >
            Delete it
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setDoing(null)}>
            Keep it
          </button>
        </div>
      )}
    </li>
  )
}
