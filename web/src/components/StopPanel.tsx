import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { ConfidenceMode, MethodName, Path, TuneResponse } from '../api/types'
import {
  addLabel,
  canRemoveLabel,
  cleanLabel,
  countExamples,
  findNode,
  labelProblem,
  mergeBlock,
  MIN_EXAMPLES,
  nodeId,
  pretty,
  removeLabel,
  renameLabel,
  splitLeaf,
  updateNode,
} from '../lib/tree'
import { toProblem, useStore, type Problem } from '../store/project'
import { ThresholdSlider } from './ThresholdSlider'
import { Field, ProblemNote } from './ui'

const METHODS: Record<MethodName, { name: string; hint: string }> = {
  knn: { name: 'Nearest examples (kNN)', hint: 'Votes among the closest training messages.' },
  centroid: {
    name: 'Average (centroid)',
    hint: 'Compares with the average message of each label.',
  },
  logreg: { name: 'Logistic regression', hint: 'Learns a boundary between labels.' },
}
const TARGET = 0.97

/** Edit the selected stop. Mount with a `key` per path so its local state resets. */
export function StopPanel({ path, onMove }: { path: Path; onMove: (path: Path) => void }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const node = findNode(project, path)
  const count = countExamples(project.examples).get(nodeId(path)) ?? 0
  const name = path.length ? pretty(path[path.length - 1]) : 'Message'

  return (
    <section className="sheet space-y-5" aria-label={`Settings for ${name}`}>
      {path.length ? <Rename path={path} onMove={onMove} /> : <h2 className="title">Message</h2>}
      {!path.length && (
        <p className="text-quiet">Every message starts here and is sorted into the first labels.</p>
      )}
      {node ? <BlockSettings path={path} /> : <LeafSettings path={path} count={count} />}
      {path.length > 0 && (
        <div className="border-t border-line pt-4">
          <button
            type="button"
            className="btn btn-danger"
            disabled={!canRemoveLabel(project, path)}
            onClick={() => {
              edit(`Remove ${name}`, (p) => removeLabel(p, path), { toast: `Removed ${name}` })
              onMove(path.slice(0, -1))
            }}
          >
            Remove {name}
          </button>
          <p className="mt-1 text-sm text-quiet">
            {canRemoveLabel(project, path)
              ? `Also removes its training messages (${count}) and its test messages.`
              : 'A block needs at least two labels. Add another first, or turn the block into one label.'}
          </p>
        </div>
      )}
    </section>
  )
}

function Rename({ path, onMove }: { path: Path; onMove: (path: Path) => void }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const parent = path.slice(0, -1)
  const current = path[path.length - 1]
  const [value, setValue] = useState(pretty(current))
  const problem = labelProblem(project, parent, value, current)
  const changed = value !== pretty(current)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const to = cleanLabel(value)
    if (problem || !changed || to === current) return
    edit(`Rename ${pretty(current)}`, (p) => renameLabel(p, path, to))
    onMove([...parent, to])
  }
  return (
    <form onSubmit={submit}>
      <Field label="Name" hint={changed && problem}>
        <span className="flex gap-2">
          <input className="field" value={value} onChange={(e) => setValue(e.target.value)} />
          {changed && (
            <button className="btn" disabled={!!problem}>
              Rename
            </button>
          )}
        </span>
      </Field>
    </form>
  )
}

function LeafSettings({ path, count }: { path: Path; count: number }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const [names, setNames] = useState('')
  const labels = [...new Set(names.split(',').map(cleanLabel).filter(Boolean))]
  const slash = labels.some((l) => l.includes('/'))
  const tests = project.test_set.filter((e) => nodeId(e.path) === nodeId(path)).length

  return (
    <>
      <p>
        {count} training {count === 1 ? 'message' : 'messages'}.{' '}
        {count < MIN_EXAMPLES && (
          <span className="text-danger">Add at least {MIN_EXAMPLES} for dependable results. </span>
        )}
        <Link className="underline underline-offset-4" to={`/examples?label=${nodeId(path)}`}>
          View messages
        </Link>
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (labels.length >= 2 && !slash)
            edit(`Split ${pretty(path[path.length - 1])}`, (p) => splitLeaf(p, path, labels))
        }}
      >
        <Field
          label="Split into subtypes"
          hint={
            slash
              ? 'Names can’t contain “/”.'
              : labels.length >= 2 && count + tests > 0
                ? `The ${count + tests} existing messages, tests included, will all go under “${pretty(labels[0])}”. Re-file them on the Messages page.`
                : 'Two or more names, separated by commas.'
          }
        >
          <span className="flex gap-2">
            <input
              className="field"
              value={names}
              placeholder="login, password reset"
              onChange={(e) => setNames(e.target.value)}
            />
            <button className="btn" disabled={labels.length < 2 || slash}>
              Split
            </button>
          </span>
        </Field>
      </form>
    </>
  )
}

function BlockSettings({ path }: { path: Path }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const node = findNode(project, path)!
  const [label, setLabel] = useState('')
  const problem = label ? labelProblem(project, path, label) : null

  return (
    <>
      <div className="space-y-2">
        <ThresholdSlider path={path} />
        <p className="text-sm text-quiet">
          Below this confidence, the message would go to the LLM.
        </p>
        {/* Remount on edits that make an old suggestion stale. */}
        <Suggest key={`${node.method}:${node.confidence}:${project.examples.length}`} path={path} />
      </div>
      <Field label="Method" hint={METHODS[node.method].hint}>
        <select
          className="field"
          value={node.method}
          onChange={(e) =>
            edit('Change method', (p) =>
              updateNode(p, path, { method: e.target.value as MethodName }),
            )
          }
        >
          {Object.entries(METHODS).map(([id, m]) => (
            <option key={id} value={id}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label="Confidence"
        hint="Each method and measure has its own scale, so set the threshold again after a change."
      >
        <select
          className="field"
          value={node.confidence}
          onChange={(e) =>
            edit('Change confidence', (p) =>
              updateNode(p, path, { confidence: e.target.value as ConfidenceMode }),
            )
          }
        >
          <option value="prob">Score of the best label</option>
          <option value="margin">Lead over the second-best label</option>
        </select>
      </Field>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!label || problem) return
          edit(`Add ${label}`, (p) => addLabel(p, path, cleanLabel(label)))
          setLabel('')
        }}
      >
        <Field label="Add a label" hint={problem}>
          <span className="flex gap-2">
            <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} />
            <button className="btn" disabled={!label || !!problem}>
              Add
            </button>
          </span>
        </Field>
      </form>
      {path.length > 0 && (
        <button
          type="button"
          className="btn"
          onClick={() =>
            edit('Turn block into one label', (p) => mergeBlock(p, path), {
              toast: 'Turned into one label. Its messages were kept.',
            })
          }
        >
          Turn into one label, keep messages
        </button>
      )}
    </>
  )
}

function Suggest({ path }: { path: Path }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TuneResponse | null>(null)
  const [error, setError] = useState<Problem | null>(null)
  const applied = findNode(project, path)?.threshold === result?.threshold

  const run = async () => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await api.tune(project, nodeId(path), TARGET))
    } catch (e) {
      setError(toProblem(e))
    } finally {
      setBusy(false)
    }
  }
  const percent = (x: number) => `${Math.round(x * 100)}%`
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={run}>
        {busy ? 'Testing thresholds…' : 'Suggest a threshold'}
      </button>
      {result && (
        <div role="status" className="space-y-2 rounded bg-side p-3 text-sm">
          <p>
            {!result.reached_target && `No threshold here reaches ${percent(TARGET)} accuracy. `}
            {result.reached_target && result.threshold === 0
              ? 'The other blocks already catch enough mistakes on your training messages, so this block may not need a threshold. Real messages are harder, so keeping one is safer.'
              : `${result.reached_target ? 'Suggested' : 'The closest is'}: ${result.threshold.toFixed(2)}.`}
          </p>
          <p>
            With {result.threshold.toFixed(2)} here, the whole tree handles{' '}
            {percent(result.validation.coverage)} of {result.validation_size} held-out training
            messages
            {result.validation.accuracy_on_handled !== null &&
              ` and gets ${percent(result.validation.accuracy_on_handled)} of those right`}
            .
          </p>
          <button
            type="button"
            className="btn"
            disabled={applied}
            onClick={() =>
              edit('Use suggested threshold', (p) =>
                updateNode(p, path, { threshold: result.threshold }),
              )
            }
          >
            {applied ? 'In use' : `Use ${result.threshold.toFixed(2)}`}
          </button>
        </div>
      )}
      {error && <ProblemNote problem={error} />}
    </>
  )
}
