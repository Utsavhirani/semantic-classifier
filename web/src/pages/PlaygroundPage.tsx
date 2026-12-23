import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { Path, Prediction, Step } from '../api/types'
import { RouteMap } from '../components/RouteMap'
import { ThresholdSlider } from '../components/ThresholdSlider'
import { Chevron, LeafSelect, ProblemNote } from '../components/ui'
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
import { usePlayground, type Recent } from '../store/playground'
import { toProblem, useStore, type Problem } from '../store/project'

export function PlaygroundPage() {
  const project = useStore((s) => s.project)!
  const markTrained = useStore((s) => s.markTrained)
  const { text, sent, result, recent, setText, send, finish, clearResult } = usePlayground()
  const [error, setError] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)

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
        finish(sent, res.prediction)
        setError(null)
        markTrained(project)
      } catch (e) {
        if (abort.signal.aborted) return
        clearResult()
        setError(toProblem(e))
      }
      setBusy(false)
    }
    const timer = setTimeout(run, 60)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [project, sent, markTrained, finish, clearResult])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    send(text, null)
  }
  const tryTest = () => {
    const others = project.test_set.filter((t) => t.text !== sent?.text)
    const pool = others.length ? others : project.test_set
    const pick = pool[Math.floor(Math.random() * pool.length)]
    send(pick.text, pick.path)
  }
  const empty = emptyLeaves(project)
  const others = recent.filter((r) => r.text !== sent?.text)

  return (
    <div className="space-y-5">
      <h1 className="sr-only">Playground</h1>
      <div>
        <form
          onSubmit={submit}
          className="flex flex-wrap items-center gap-2 rounded-[14px] border border-edge bg-raised p-1.5 transition-colors focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--soft)] hover:border-ink focus-within:hover:border-accent"
        >
          <input
            autoFocus
            aria-label="Message"
            placeholder="Type a customer message, such as “I was charged twice”"
            className="min-h-11 min-w-0 flex-[1_1_18rem] bg-transparent px-3.5 text-lg font-medium outline-none placeholder:font-normal"
            maxLength={MAX_TEXT}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-quiet min-h-11! max-sm:flex-1"
            disabled={!project.test_set.length}
            title={project.test_set.length ? undefined : 'Your test set is empty'}
            onClick={tryTest}
          >
            Try a test message
          </button>
          <button className="btn btn-main min-h-11! min-w-24 max-sm:flex-1" disabled={!text.trim()}>
            Send
          </button>
        </form>
        {others.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <h2 className="mr-1 text-quiet">Recent</h2>
            {others.slice(0, 5).map((r) => (
              <RecentChip key={r.text} item={r} onPick={() => send(r.text, r.expected)} />
            ))}
          </div>
        )}
      </div>

      {empty.length > 0 && !error && (
        <ProblemNote
          problem={{
            message: 'These labels need training messages before you can send anything:',
            problems: empty.map(prettyPath),
          }}
          action={
            <Link className="btn" to="/examples">
              Add messages
            </Link>
          }
        />
      )}
      {error && (
        <ProblemNote
          problem={error}
          onRetry={sent ? () => send(sent.text, sent.expected) : undefined}
        />
      )}

      <div className="grid gap-6 lg:items-start lg:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_22.5rem]">
        <RouteMap
          className="h-[60vh] lg:sticky lg:top-6 lg:h-[max(26rem,calc(100vh-11.5rem))]"
          project={project}
          prediction={result?.prediction}
          runId={result?.id}
        />
        <div
          aria-live="polite"
          aria-busy={busy}
          className={`max-sm:order-first ${busy && result ? 'opacity-70 transition-opacity delay-200' : ''}`}
        >
          {result && sent ? (
            <Outcome
              key={result.id}
              prediction={result.prediction}
              expected={result.id === sent.id ? sent.expected : null}
            />
          ) : (
            <p className="rounded-[14px] border border-dashed border-edge/60 p-5 text-quiet">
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

function RecentChip({ item, onPick }: { item: Recent; onPick: () => void }) {
  return (
    <button type="button" className="chip" onClick={onPick}>
      <span className="max-w-56 truncate">{item.text}</span>
      <span className={item.escalated ? 'text-danger' : 'text-quiet'}>
        {item.escalated ? 'Ask the LLM' : pretty(item.path[item.path.length - 1])}
      </span>
    </button>
  )
}

const blockName = (id: string) => (id === ROOT_ID ? 'First block' : pretty(id.split('/').pop()!))

function Outcome({ prediction, expected }: { prediction: Prediction; expected: Path | null }) {
  const { path, escalated, trace } = prediction
  const last = trace[trace.length - 1]
  const right = expected && !escalated && samePath(expected, path)

  return (
    <section className="sheet space-y-4 shadow-float">
      <div>
        <p className={`font-semibold ${escalated ? 'text-danger' : 'text-accent'}`}>
          {escalated ? 'Would ask the LLM' : 'Handled without the LLM'}
        </p>
        <h2 className="headline first-letter:uppercase">
          {escalated ? `Not sure it’s ${pretty(last.label)}` : pretty(path[path.length - 1])}
        </h2>
        <p className="mt-1 text-quiet first-letter:uppercase">
          {escalated
            ? `${blockName(last.node_id)} needs ${last.threshold.toFixed(2)} to decide and got ${last.confidence.toFixed(2)}.`
            : path.slice(0, -1).map(pretty).join(', ')}
        </p>
        {expected && (
          <p className="mt-2">
            The right answer is <strong className="font-semibold">{prettyPath(expected)}</strong>
            {!escalated && (right ? ', so this is correct.' : ', so this one is wrong.')}
          </p>
        )}
      </div>
      <div className="divide-y divide-line border-y border-line">
        {trace.map((step) => (
          <StepRow key={step.node_id} step={step} isLast={step === last} />
        ))}
      </div>
      {/* Test messages stay out of training, or test scores stop meaning anything. */}
      {!expected && <Teach text={prediction.text} />}
    </section>
  )
}

function Teach({ text }: { text: string }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const [label, setLabel] = useState<Path | null>(null)
  const leaves = leafPaths(project)
  const known = project.examples.find((e) => e.text === text)
  if (known)
    return (
      <p className="text-sm text-quiet">
        This message is in the training set, under {prettyPath(known.path)}.
      </p>
    )
  const chosen = label && leaves.some((l) => samePath(l, label)) ? label : null
  return (
    <div>
      <p className="mb-1.5 font-medium">Add it to training as</p>
      <div className="flex gap-2">
        <LeafSelect label="Correct label" leaves={leaves} value={chosen} onChange={setLabel} />
        <button
          type="button"
          className="btn shrink-0"
          disabled={!chosen}
          onClick={() =>
            edit(
              'Add training message',
              (p) => ({ ...p, examples: [...p.examples, { text, path: chosen!, tags: [] }] }),
              { toast: `Added to ${prettyPath(chosen!)}` },
            )
          }
        >
          Add
        </button>
      </div>
    </div>
  )
}

/** Only the deciding block starts open. Using a step keeps it open while results change. */
function StepRow({ step, isLast }: { step: Step; isLast: boolean }) {
  const project = useStore((s) => s.project)!
  const [pinned, setPinned] = useState<boolean | null>(null)
  const open = pinned ?? isLast
  const path = step.node_id === ROOT_ID ? [] : step.node_id.split('/')
  const margin = findNode(project, path)?.confidence === 'margin'
  const scores = Object.entries(step.scores).sort((a, b) => b[1] - a[1])
  const color = step.escalated ? 'bg-danger' : 'bg-accent'
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 py-2 text-left"
        onClick={() => setPinned(!open)}
      >
        <Chevron open={open} />
        <span className="min-w-0 flex-1">
          <strong className="font-semibold">{blockName(step.node_id)}</strong>{' '}
          {step.escalated ? 'leaned to' : 'chose'} {pretty(step.label)}
        </span>
        <span className={`font-semibold tabular-nums ${step.escalated ? 'text-danger' : ''}`}>
          {step.confidence.toFixed(2)}
          {margin && ' lead'}
        </span>
      </button>
      {open && (
        <div
          className="space-y-4 pb-4"
          onPointerDown={() => setPinned(true)}
          onKeyDown={() => setPinned(true)}
        >
          <ul className="space-y-1.5 text-sm">
            {scores.map(([label, score]) => (
              <li key={label} className="grid grid-cols-[7.75rem_1fr_2.25rem] items-center gap-2.5">
                <span className={`truncate ${label === step.label ? 'font-semibold' : ''}`}>
                  {pretty(label)}
                </span>
                <span className="h-1.5 overflow-hidden rounded-full bg-line">
                  <span
                    className={`block h-full rounded-full ${label === step.label ? color : 'bg-edge'}`}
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
              <h3 className="font-semibold">Closest training messages</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {step.neighbors.map((n, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">
                      {n.text} <span className="text-quiet">({pretty(n.label)})</span>
                    </span>
                    <span className="text-quiet tabular-nums">{n.similarity.toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
