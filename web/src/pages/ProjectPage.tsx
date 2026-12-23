import { useEffect, useState, type ChangeEvent } from 'react'
import { api } from '../api/client'
import type { EmbedderInfo } from '../api/types'
import { Field, ProblemNote } from '../components/ui'
import { fileName, saveFile } from '../lib/format'
import { parseProject } from '../lib/tree'
import { toProblem, useStore, type Problem } from '../store/project'

export function ProjectPage() {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const loadSample = useStore((s) => s.loadSample)
  const startBlank = useStore((s) => s.startBlank)
  const [embedders, setEmbedders] = useState<EmbedderInfo[]>([])
  const [error, setError] = useState<Problem | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    api.embedders().then(setEmbedders, (e) => setError(toProblem(e)))
  }, [])

  const attempt = async (done: string, fn: () => Promise<void> | void) => {
    setError(null)
    setNote(null)
    try {
      await fn()
      setNote(done)
    } catch (e) {
      setError(toProblem(e))
    }
  }
  const open = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    void attempt(`Opened ${file.name}. Undo brings the previous project back.`, async () => {
      const next = parseProject(await file.text())
      edit('Open a project', () => next)
    })
  }
  const download = () =>
    saveFile(
      new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
      `${fileName(project.name)}.json`,
    )
  const [exporting, setExporting] = useState(false)
  const classifierFile = `${fileName(project.name)}.semclf`
  const exportClassifier = async () => {
    setExporting(true)
    await attempt(`Downloaded ${classifierFile}.`, async () => {
      saveFile(await api.export(project), classifierFile)
    })
    setExporting(false)
  }

  const id = (e: { kind: string; model: string }) => `${e.kind}:${e.model}`
  // Embedders that need an API key aren't supported in the UI yet.
  const usable = embedders.filter((e) => !e.needs_key)
  const known = usable.some((e) => id(e) === id(project.embedder))

  return (
    <div className="grid max-w-4xl gap-5 md:grid-cols-2">
      <section className="sheet space-y-4">
        <h2 className="sign">Settings</h2>
        <Field label="Project name">
          <input
            className="field"
            value={project.name}
            onChange={(e) =>
              edit('Rename project', (p) => ({ ...p, name: e.target.value }), 'project-name')
            }
          />
        </Field>
        <Field
          label="Embedding model"
          hint={
            usable.find((e) => id(e) === id(project.embedder))?.description ??
            'Turns messages into numbers the blocks can compare.'
          }
        >
          <select
            className="field"
            value={id(project.embedder)}
            onChange={(e) => {
              const next = usable.find((x) => id(x) === e.target.value)
              if (next)
                edit('Change embedding model', (p) => ({
                  ...p,
                  embedder: { kind: next.kind, model: next.model },
                }))
            }}
          >
            {!known && <option value={id(project.embedder)}>{project.embedder.model}</option>}
            {usable.map((e) => (
              <option key={id(e)} value={id(e)}>
                {e.kind === 'hashing' ? 'Word matching (baseline)' : e.model}
              </option>
            ))}
          </select>
        </Field>
      </section>
      <section className="sheet space-y-3">
        <h2 className="sign">Project file</h2>
        <p className="text-quiet">
          Your project is saved in this browser only. Download a copy to back it up or move it.
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-main" onClick={download}>
            Download project
          </button>
          <label className="btn cursor-pointer focus-within:outline-3 focus-within:outline-offset-2">
            Open a project
            <input type="file" className="sr-only" accept=".json" onChange={open} />
          </label>
        </div>
        <div className="flex flex-wrap gap-3 border-t border-line pt-3">
          <button
            type="button"
            className="btn"
            onClick={() =>
              attempt('Loaded the sample. Undo brings the previous project back.', loadSample)
            }
          >
            Load the sample
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              attempt('Started a blank project. Undo brings the previous one back.', startBlank)
            }
          >
            Start blank
          </button>
        </div>
        {note && <p role="status">{note}</p>}
        {error && <ProblemNote problem={error} />}
      </section>
      <section className="sheet min-w-0 space-y-3 md:col-span-2">
        <h2 className="sign">Use it in your bot</h2>
        <p className="text-quiet">
          The .semclf file holds the trained classifier with your current thresholds. Load it with
          the Python library in this project’s core folder.
        </p>
        <button
          type="button"
          className="btn btn-main"
          disabled={exporting}
          onClick={() => void exportClassifier()}
        >
          {exporting ? 'Preparing…' : 'Download classifier'}
        </button>
        <pre className="overflow-x-auto rounded bg-ground p-4 text-sm">{`# pip install ./core
from semclf import HierarchicalClassifier

clf = HierarchicalClassifier.load("${classifierFile}")
result = clf.predict("I was charged twice")

if result.escalated:
    answer = ask_llm("I was charged twice")  # your own LLM call
else:
    print(result.path)`}</pre>
      </section>
    </div>
  )
}
