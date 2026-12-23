import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ProblemNote } from '../components/ui'
import { percent } from '../lib/format'
import { blockIds, canReuse, reuseSettings, type Run } from '../lib/runs'
import { findNode, prettyPath, ROOT_ID } from '../lib/tree'
import { useStore } from '../store/project'
import { useRuns } from '../store/runs'
import { useToast } from '../store/toast'

const MAX = 4
const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function RunsPage() {
  const { runs, loaded, saveFailed, rename, remove, restore } = useRuns()
  const show = useToast((s) => s.show)
  const [picked, setPicked] = useState<string[] | null>(null)
  if (!loaded) return <p className="text-quiet">Loading saved runs…</p>
  if (!runs.length)
    return (
      <div className="sheet max-w-xl">
        <h2 className="title">No saved runs yet</h2>
        <p className="mt-1">
          Save a run on the{' '}
          <Link className="link" to="/evals">
            Evals page
          </Link>
          , change something, and save another. They’ll appear side by side here.
        </p>
      </div>
    )
  // Until something is picked, compare the two newest. Oldest first, so changes read forward.
  const ids = picked ?? runs.slice(0, 2).map((r) => r.id)
  const chosen = runs.filter((r) => ids.includes(r.id)).reverse()
  const toggle = (id: string) =>
    setPicked(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])

  return (
    <div className="space-y-6">
      <h1 className="sr-only">Runs</h1>
      {saveFailed && (
        <ProblemNote problem={{ message: 'This browser couldn’t save your runs.', problems: [] }} />
      )}
      {chosen.length > 0 && <Comparison runs={chosen} />}
      <section className="sheet">
        <h2 className="title">Saved runs</h2>
        <p className="text-quiet">Tick up to {MAX} to compare.</p>
        <ul className="mt-2 divide-y divide-line">
          {runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <input
                type="checkbox"
                className="size-5"
                aria-label={`Compare ${r.name}`}
                checked={ids.includes(r.id)}
                disabled={!ids.includes(r.id) && chosen.length >= MAX}
                onChange={() => toggle(r.id)}
              />
              <input
                aria-label="Run name"
                className="field w-72! max-w-full"
                value={r.name}
                onChange={(e) => rename(r.id, e.target.value)}
              />
              <span className="flex-1 text-quiet">
                {when(r.at)}, handles {percent(r.endToEnd.coverage)}, {r.endToEnd.wrong} wrong
              </span>
              <button
                type="button"
                className="btn btn-quiet"
                aria-label={`Delete run ${r.name}`}
                onClick={() => {
                  remove(r.id)
                  show(`Deleted ${r.name || 'run'}`, () => {
                    restore(r)
                    useToast.getState().dismiss()
                  })
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

type Row = {
  name: string
  text: (r: Run) => string
  /** Numeric value and which direction is better, for measured rows. */
  value?: (r: Run) => number | null | undefined
  better?: 'high' | 'low'
  unit?: 'points' | 'count' | 'ms'
}

const RESULTS: Row[] = [
  {
    name: 'Handled without the LLM',
    text: (r) => percent(r.endToEnd.coverage),
    value: (r) => r.endToEnd.coverage,
    better: 'high',
    unit: 'points',
  },
  {
    name: 'Right, of those handled',
    text: (r) => percent(r.endToEnd.accuracy_on_handled),
    value: (r) => r.endToEnd.accuracy_on_handled,
    better: 'high',
    unit: 'points',
  },
  {
    name: 'Wrong answers',
    text: (r) => `${r.endToEnd.wrong}`,
    value: (r) => r.endToEnd.wrong,
    better: 'low',
    unit: 'count',
  },
  {
    name: 'LLM calls per 1,000 messages',
    text: (r) => `${Math.round(r.endToEnd.escalation_rate * 1000)}`,
    value: (r) => Math.round(r.endToEnd.escalation_rate * 1000),
    better: 'low',
    unit: 'count',
  },
  {
    name: 'Typical time per message',
    text: (r) => (r.latencyMs === null ? 'n/a' : `${r.latencyMs.toFixed(1)} ms`),
    // Timing varies from run to run, so it is shown without a verdict.
  },
]

const SETUP: Row[] = [
  { name: 'Embedding model', text: (r) => r.embedder },
  { name: 'Training messages', text: (r) => `${r.trainingCount}` },
  { name: 'Test messages', text: (r) => `${r.endToEnd.n}` },
]

function delta(row: Row, run: Run, base: Run) {
  const a = row.value?.(base)
  const b = row.value?.(run)
  if (a == null || b == null || !row.better) return null
  const diff = row.unit === 'points' ? (b - a) * 100 : b - a
  if (Math.abs(diff) < 0.05) return null
  const amount = row.unit === 'points' ? `${Math.abs(diff).toFixed(1)} points` : Math.abs(diff)
  const good = row.better === 'high' ? diff > 0 : diff < 0
  return { text: `${amount} ${diff > 0 ? 'higher' : 'lower'}`, good }
}

function Comparison({ runs }: { runs: Run[] }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const [reused, setReused] = useState<string | null>(null)
  const base = runs[0]
  const comparable = runs.every((r) => r.testKey === base.testKey)
  const blocks: Row[] = blockIds(runs).map((id) => ({
    name: id === ROOT_ID ? 'First block' : prettyPath(id.split('/')),
    text: (r) => {
      const node = findNode({ ...project, nodes: r.nodes }, id === ROOT_ID ? [] : id.split('/'))
      if (!node) return 'not in this tree'
      const lead = node.confidence === 'margin' ? ' lead' : ''
      return `${node.method}, ${node.threshold.toFixed(2)}${lead}`
    },
  }))

  const section = (title: string, rows: Row[]) => (
    <tbody>
      <tr>
        <th
          scope="colgroup"
          colSpan={runs.length + 1}
          className="pt-5 pb-1 text-left text-lg font-semibold"
        >
          {title}
        </th>
      </tr>
      {rows.map((row) => {
        return (
          <tr key={row.name} className="border-t border-line align-top">
            <th scope="row" className="py-1.5 pr-4 text-left font-normal">
              {row.name}
            </th>
            {runs.map((r) => {
              const d = comparable && r !== base ? delta(row, r, base) : null
              const differs = rows !== RESULTS && row.text(r) !== row.text(base)
              return (
                <td key={r.id} className="py-1.5 pr-4 tabular-nums">
                  <span
                    className={
                      differs ? 'rounded bg-soft px-1.5 py-0.5 font-semibold text-accent' : ''
                    }
                  >
                    {row.text(r)}
                  </span>
                  {d && (
                    <span className={`block text-sm ${d.good ? 'text-accuracy' : 'text-danger'}`}>
                      {d.text}, {d.good ? 'better' : 'worse'}
                    </span>
                  )}
                </td>
              )
            })}
          </tr>
        )
      })}
    </tbody>
  )

  return (
    <section className="sheet">
      <h2 className="title">{runs.length > 1 ? 'Side by side' : 'One run'}</h2>
      {!comparable && (
        <p role="note" className="mt-2 border-l-4 border-accent pl-3">
          These runs used different test messages, so their results can’t be compared directly. No
          differences are shown.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-xl">
          <thead>
            <tr className="align-top">
              <td />
              {runs.map((r) => (
                <th key={r.id} scope="col" className="pt-3 pr-4 text-left font-semibold">
                  {r.name || 'Unnamed run'}
                  <span className="block text-sm font-normal text-quiet">{when(r.at)}</span>
                </th>
              ))}
            </tr>
          </thead>
          {section('Results', RESULTS)}
          {section('Setup', SETUP)}
          {section('Method and threshold per block', blocks)}
          <tfoot>
            <tr>
              <td />
              {runs.map((r) => (
                <td key={r.id} className="pt-4 pr-4">
                  <button
                    type="button"
                    className="btn"
                    disabled={!canReuse(project, r)}
                    title={
                      canReuse(project, r)
                        ? undefined
                        : 'The labels in your tree have changed since'
                    }
                    onClick={() => {
                      edit('Use settings from a run', (p) => reuseSettings(p, r))
                      setReused(r.id)
                    }}
                  >
                    Use these settings
                  </button>
                  {reused === r.id && (
                    <span role="status" className="block text-sm">
                      Methods and thresholds applied.
                    </span>
                  )}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-3 text-sm text-quiet">
        {runs.length > 1 && 'Differences are against the first column. '}With {base.endToEnd.n} test
        messages, one message moves a result by about {percent(1 / base.endToEnd.n)}.
      </p>
    </section>
  )
}
