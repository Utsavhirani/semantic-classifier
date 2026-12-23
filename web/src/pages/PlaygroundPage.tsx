import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { Path, Prediction, Step } from '../api/types'
import { RouteMap } from '../components/RouteMap'
import { ThresholdSlider } from '../components/ThresholdSlider'
import { LeafSelect, ProblemNote } from '../components/ui'
import { MAX_TEXT } from '../lib/importing'
import {
  emptyLeaves,
  findNode,
  leafPaths,
  pretty,
  prettyPath,
  ROOT_ID,
  samePath,
} from '../lib/tree'
import { toProblem, useStore, type Problem } from '../store/project'

interface Sent {
  text: string
  /** Known answer, when the message came from the test set. */
  expected: Path | null
  id: number
}

export function PlaygroundPage() {
  const project = useStore((s) => s.project)!
  const markTrained = useStore((s) => s.markTrained)
  const [text, setText] = useState('')
  const [sent, setSent] = useState<Sent | null>(null)
  const [prediction, setPrediction] = useState<Prediction | null>(null)
  const [error, setError] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const nextId = useRef(1)

  // Runs for each message, and again when the project changes under it (a threshold moved,
  // an example was added), so the route on screen always matches the current settings.
  useEffect(() => {
    if (!sent) return
    const abort = new AbortController()
    const run = async () => {
      setBusy(true)
      try {
        const res = await api.predict(project, sent.text, abort.signal)
        if (abort.signal.aborted) return
        setPrediction(res.prediction)
        setError(null)
        markTrained(project)
      } catch (e) {
        if (abort.signal.aborted) return
        setPrediction(null)
        setError(toProblem(e))
      }
      setBusy(false)
    }
    const timer = setTimeout(run, 60)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [project, sent, markTrained])

  const send = useCallback((message: string, expected: Path | null) => {
    if (!message.trim()) return
    setPrediction(null)
    setSent({ text: message.trim(), expected, id: nextId.current++ })
  }, [])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    send(text, null)
  }
  const tryTest = () => {
    const pick = project.test_set[Math.floor(Math.random() * project.test_set.length)]
    setText(pick.text)
    send(pick.text, pick.path)
  }
  const empty = emptyLeaves(project)

  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="flex flex-wrap gap-3">
        <input
          autoFocus
          aria-label="Message"
          placeholder="Type a customer message, such as “I was charged twice”"
          className="field min-h-12! min-w-60 flex-1 px-4! text-lg"
          maxLength={MAX_TEXT}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn btn-main min-h-12! px-6!" disabled={!text.trim()}>
          Send
        </button>
        <button
          type="button"
          className="btn min-h-12!"
          disabled={!project.test_set.length}
          onClick={tryTest}
        >
          Try a test message
        </button>
      </form>

      {!sent && empty.length > 0 && (
        <ProblemNote
          problem={{
            message: 'These labels need training messages before you can send anything:',
            problems: empty.map(prettyPath),
          }}
        />
      )}
      {error && <ProblemNote problem={error} />}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="h-80 sm:h-[60vh] lg:sticky lg:top-5 lg:h-[calc(100vh-13rem)]">
          <RouteMap project={project} prediction={prediction} runId={sent?.id} />
        </div>
        <div aria-live="polite" className="space-y-5">
          {prediction && sent ? (
            <>
              <Outcome key={sent.id} prediction={prediction} expected={sent.expected} />
              {prediction.trace.map((step) => (
                <StepDetail key={step.node_id} step={step} />
              ))}
            </>
          ) : (
            <p className="text-quiet">
              {busy
                ? 'Sorting the message. The first one after a change also trains the classifier.'
                : 'Send a message to see the route it takes, how sure each block is, and where it would leave for the LLM.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function Outcome({ prediction, expected }: { prediction: Prediction; expected: Path | null }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const [label, setLabel] = useState<Path | null>(null)
  const { path, escalated, trace, text } = prediction
  const last = trace[trace.length - 1]
  const right = expected && !escalated && samePath(expected, path)
  const inTraining = project.examples.some((e) => e.text === text)
  const leaves = leafPaths(project)
  const chosen = label && leaves.some((l) => samePath(l, label)) ? label : null

  return (
    <section className={`sheet border-t-8 ${escalated ? 'border-exit' : 'border-route'}`}>
      <h2 className="sign">{escalated ? 'Would ask the LLM' : prettyPath(path)}</h2>
      <p className="text-quiet">
        {escalated
          ? `${last.node_id === ROOT_ID ? 'The first block' : pretty(last.label && last.node_id.split('/').pop()!)} was ${last.confidence.toFixed(2)} sure of “${pretty(last.label)}” and needs ${last.threshold.toFixed(2)}.`
          : 'Handled without the LLM.'}
      </p>
      {expected && (
        <p className="mt-2">
          Expected answer: <strong className="font-semibold">{prettyPath(expected)}</strong>
          {!escalated && (right ? ', which matches.' : ', so this one is wrong.')}
        </p>
      )}
      {/* Test messages stay out of training, or test scores stop meaning anything. */}
      {!expected &&
        (inTraining ? (
          <p className="mt-3 text-sm text-quiet">This message is in the training set.</p>
        ) : (
          <div className="mt-3 flex gap-2">
            <LeafSelect label="Correct label" leaves={leaves} value={chosen} onChange={setLabel} />
            <button
              type="button"
              className="btn shrink-0"
              disabled={!chosen}
              onClick={() =>
                edit('Add training message', (p) => ({
                  ...p,
                  examples: [...p.examples, { text, path: chosen!, tags: [] }],
                }))
              }
            >
              Teach this
            </button>
          </div>
        ))}
    </section>
  )
}

function StepDetail({ step }: { step: Step }) {
  const project = useStore((s) => s.project)!
  const path = step.node_id === ROOT_ID ? [] : step.node_id.split('/')
  const node = findNode(project, path)
  const scores = Object.entries(step.scores).sort((a, b) => b[1] - a[1])
  return (
    <section className="sheet space-y-3">
      <h3 className="flex items-baseline justify-between text-lg font-semibold">
        {path.length ? pretty(path[path.length - 1]) : 'First block'}
        <span className={`tabular-nums ${step.escalated ? 'text-exit' : 'text-route'}`}>
          {step.confidence.toFixed(2)} {node?.confidence === 'margin' && 'lead'}
        </span>
      </h3>
      <ul className="space-y-1">
        {scores.map(([label, score]) => (
          <li key={label} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-2">
            <span className={`truncate ${label === step.label ? 'font-semibold' : ''}`}>
              {pretty(label)}
            </span>
            <span className="h-2.5 bg-ground">
              <span
                className={`block h-full ${
                  label !== step.label ? 'bg-line' : step.escalated ? 'bg-exit' : 'bg-route'
                }`}
                style={{ width: `${score * 100}%` }}
              />
            </span>
            <span className="text-right tabular-nums">{score.toFixed(2)}</span>
          </li>
        ))}
      </ul>
      <ThresholdSlider path={path} />
      {step.neighbors.length > 0 && (
        <div>
          <h4 className="font-medium">Closest training messages</h4>
          <ul>
            {step.neighbors.map((n, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="min-w-0 break-words">
                  {n.text} <span className="text-sm text-quiet">{pretty(n.label)}</span>
                </span>
                <span className="text-quiet tabular-nums">{n.similarity.toFixed(2)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
