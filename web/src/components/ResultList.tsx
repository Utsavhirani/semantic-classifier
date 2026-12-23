import { useState } from 'react'
import { api } from '../api/client'
import type { EvalItem, EvalReport, TestSource } from '../api/types'
import { correctLabel, moveToTraining } from '../lib/fixing'
import { leafPaths, prettyPath, pretty, ROOT_ID, samePath, trainingKey } from '../lib/tree'
import { useKeyed } from '../lib/useKeyed'
import { useStore } from '../store/project'
import { Chevron, LeafSelect, ProblemNote } from './ui'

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
    <section>
      <h2 className="title">Messages</h2>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Filter messages">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={g.id === group.id}
            className="chip"
            onClick={() => {
              setPicked(g.id)
              setLimit(PAGE)
            }}
          >
            {g.name} <span className="tabular-nums">{g.items.length}</span>
          </button>
        ))}
      </div>
      {group.items.length === 0 && <p className="text-quiet">{group.empty}</p>}
      <ul className="divide-y divide-line border-t border-line">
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
  const edit = useStore((s) => s.edit)
  const [open, setOpen] = useState(false)
  const right = wouldBeRight(item)
  return (
    <li>
      <div className="flex items-center gap-3 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          className="group flex min-h-10 min-w-0 flex-1 items-start gap-2 py-1.5 text-left"
          onClick={() => setOpen(!open)}
        >
          <span className="pt-0.5">
            <Chevron open={open} />
          </span>
          <span className="grid min-w-0 flex-1 gap-x-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <span className="min-w-0 font-semibold break-words group-hover:underline">
              {item.text}
              {item.tags.length > 0 && (
                <span className="ml-2 text-sm font-normal text-quiet">{item.tags.join(', ')}</span>
              )}
            </span>
            <span className={right ? 'md:col-span-2' : ''}>
              <span className="text-quiet">{right ? 'is' : 'should be'}</span>{' '}
              {pretty(item.gold[item.gold.length - 1])}
            </span>
            {!right && (
              <span>
                <span className="text-quiet">guessed</span>{' '}
                {pretty(item.best_guess[item.best_guess.length - 1])}
              </span>
            )}
          </span>
        </button>
        {source === 'project' && item.status !== 'correct' && (
          <button
            type="button"
            className="btn max-sm:hidden"
            aria-label={`Move “${item.text}” to training`}
            onClick={() => moveItem(edit, item)}
          >
            Move to training
          </button>
        )}
      </div>
      {open && <Explain item={item} source={source} />}
    </li>
  )
}

const moveItem = (edit: ReturnType<typeof useStore.getState>['edit'], item: EvalItem) =>
  edit('Move test message to training', (p) => moveToTraining(p, item), {
    toast: 'Moved to training and out of the test set',
  })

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
    <div className="mb-3 space-y-4 rounded-xl bg-side p-4">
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
            className={item.status === 'correct' ? 'btn' : 'btn sm:hidden'}
            onClick={() => moveItem(edit, item)}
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
            onChange={(path) =>
              edit('Correct label', (p) => correctLabel(p, item, path), {
                toast: `Label changed to ${prettyPath(path)}`,
              })
            }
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
