import { useState } from 'react'
import { api } from '../api/client'
import type { EvalItem, EvalReport, TestSource } from '../api/types'
import { correctLabel, moveToTraining } from '../lib/fixing'
import { leafPaths, prettyPath, pretty, ROOT_ID, samePath, trainingKey } from '../lib/tree'
import { useKeyed } from '../lib/useKeyed'
import { useStore } from '../store/project'
import { LeafSelect, ProblemNote } from './ui'

const PAGE = 25
const wouldBeRight = (i: EvalItem) => samePath(i.best_guess, i.gold)

const FILTERS: { id: string; name: string; test: (i: EvalItem) => boolean; empty: string }[] = [
  {
    id: 'wrong',
    name: 'Wrong',
    test: (i) => i.status === 'wrong',
    empty: 'No wrong answers got through at these thresholds.',
  },
  {
    id: 'caught',
    name: 'Mistakes caught',
    test: (i) => i.status === 'escalated' && !wouldBeRight(i),
    empty: 'The thresholds didn’t catch any mistakes.',
  },
  {
    id: 'wasted',
    name: 'Escalated but right',
    test: (i) => i.status === 'escalated' && wouldBeRight(i),
    empty: 'No unnecessary LLM calls.',
  },
  {
    id: 'correct',
    name: 'Right',
    test: (i) => i.status === 'correct',
    empty: 'Nothing was handled correctly without the LLM.',
  },
]

export function ResultList({ report, source }: { report: EvalReport; source: TestSource }) {
  const groups = FILTERS.map((f) => ({ ...f, items: report.items.filter(f.test) }))
  const [picked, setPicked] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)
  // Start on the first group worth looking at.
  const group =
    groups.find((g) => g.id === picked) ?? groups.find((g) => g.items.length) ?? groups[0]

  return (
    <section className="sheet">
      <h2 className="sign">Messages</h2>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Filter messages">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={g.id === group.id}
            className={`btn ${g.id === group.id ? 'bg-sign! ring-ink!' : ''}`}
            onClick={() => {
              setPicked(g.id)
              setLimit(PAGE)
            }}
          >
            {g.name} <span className="ml-1.5 tabular-nums">{g.items.length}</span>
          </button>
        ))}
      </div>
      {group.items.length === 0 && <p className="text-quiet">{group.empty}</p>}
      <ul className="divide-y divide-line">
        {group.items.slice(0, limit).map((item) => (
          <Result key={`${item.text}|${item.gold.join('/')}`} item={item} source={source} />
        ))}
      </ul>
      {group.items.length > limit && (
        <button type="button" className="btn mt-3" onClick={() => setLimit(limit + PAGE)}>
          Show more ({group.items.length - limit} left)
        </button>
      )}
    </section>
  )
}

function Result({ item, source }: { item: EvalItem; source: TestSource }) {
  const [open, setOpen] = useState(false)
  const right = wouldBeRight(item)
  return (
    <li>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="py-2">
          <span className="font-medium">{item.text}</span>
          <span className="ml-3 text-sm text-quiet">
            {right
              ? prettyPath(item.gold)
              : `should be ${prettyPath(item.gold)}, guessed ${prettyPath(item.best_guess)}`}
            {item.tags.length > 0 && ` (${item.tags.join(', ')})`}
          </span>
        </summary>
        {open && <Explain item={item} source={source} />}
      </details>
    </li>
  )
}

function Explain({ item, source }: { item: EvalItem; source: TestSource }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const at = item.first_wrong_node ?? item.escalated_at
  const { data, error } = useKeyed(`${trainingKey(project)}|${item.text}`, (signal) =>
    api.explain(project, item.text, signal),
  )
  const trace = data?.prediction.trace
  const step = trace?.find((s) => s.node_id === at) ?? trace?.[trace.length - 1]
  // With an automatic split the message is one of the examples; it doesn't explain itself.
  const neighbors = step?.neighbors.filter((n) => n.text !== item.text).slice(0, 3)
  const block =
    step && (step.node_id === ROOT_ID ? 'the first block' : pretty(step.node_id.split('/').pop()!))

  return (
    <div className="mb-3 space-y-3 rounded bg-ground p-4">
      {error && <ProblemNote problem={error} />}
      {!step && !error && <p className="text-quiet">Finding the closest training messages…</p>}
      {step && neighbors && (
        <div>
          <p className="font-medium">
            {item.first_wrong_node ? `Went wrong at ${block}` : `Decided at ${block}`}, which was{' '}
            {step.confidence.toFixed(2)} sure of “{pretty(step.label)}”. Closest training messages:
          </p>
          <ul className="mt-1 max-w-xl">
            {neighbors.map((n, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>
                  {n.text} <span className="text-sm text-quiet">{pretty(n.label)}</span>
                </span>
                <span className="text-quiet tabular-nums">{n.similarity.toFixed(2)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {source === 'project' && (
          <button
            type="button"
            className="btn"
            onClick={() => edit('Move test message to training', (p) => moveToTraining(p, item))}
          >
            Move to training
          </button>
        )}
        <span className="flex items-center gap-2">
          Right label
          <LeafSelect
            className="w-64!"
            label={`Right label for “${item.text}”`}
            leaves={leafPaths(project)}
            value={item.gold}
            onChange={(path) => edit('Correct label', (p) => correctLabel(p, item, path))}
          />
        </span>
      </div>
      {source === 'project' && (
        <p className="text-sm text-quiet">
          Moving takes the message out of the test set, so the score stays honest. Adding several
          similar messages of your own teaches more than one.
        </p>
      )}
    </div>
  )
}
