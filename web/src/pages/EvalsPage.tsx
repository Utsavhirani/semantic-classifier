import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { EvalReport, Project, TestSource } from '../api/types'
import { Confusion } from '../components/Confusion'
import { ResultList } from '../components/ResultList'
import { SweepChart } from '../components/SweepChart'
import { ProblemNote, Slider } from '../components/ui'
import { AI_TAG } from '../lib/drafting'
import { money, percent } from '../lib/format'
import { CHART_INSET as INSET } from '../lib/layout'
import { describeSettings, makeRun } from '../lib/runs'
import { emptyLeaves, nodeId, pretty, prettyPath, ROOT_ID, trainingKey } from '../lib/tree'
import { useKeyed } from '../lib/useKeyed'
import { toProblem, useStore, type Problem } from '../store/project'
import { useRuns } from '../store/runs'

const LATENCY_SAMPLES = 20
const blockName = (id: string) => (id === ROOT_ID ? 'First block' : prettyPath(id.split('/')))
const thresholdKey = (p: Project) => JSON.stringify(p.nodes.map((n) => n.threshold))

export function EvalsPage() {
  const project = useStore((s) => s.project)!
  const empty = emptyLeaves(project)
  if (empty.length)
    return (
      <ProblemNote
        problem={{
          message: 'Every label needs training messages before you can evaluate. Still empty:',
          problems: empty.map(prettyPath),
        }}
      />
    )
  return <Evals project={project} />
}

function Evals({ project }: { project: Project }) {
  const markTrained = useStore((s) => s.markTrained)
  const [node, setNode] = useState<string | null>(null)
  const dataKey = useMemo(() => trainingKey(project) + JSON.stringify(project.test_set), [project])
  const { data, error, stale, retry } = useKeyed(
    dataKey + thresholdKey(project),
    async (signal) => {
      const response = await api.evaluate(project, 0, signal)
      return { response, project }
    },
  )
  useEffect(() => {
    // With an automatic split, the server trained on part of the messages only.
    if (data && data.response.test_source !== 'split') markTrained(data.project)
  }, [data, markTrained])

  if (error) return <ProblemNote problem={error} onRetry={retry} />
  if (!data) return <Loading />
  const { report, test_source } = data.response
  const selected = node && project.nodes.some((n) => nodeId(n.path) === node) ? node : null
  const blockReport = report.per_node[selected ?? ROOT_ID]

  return (
    <div className={`space-y-10 transition-opacity ${stale ? 'opacity-70' : ''}`} aria-busy={stale}>
      <Summary report={report} source={test_source} stale={stale} />
      <div className="grid gap-x-12 gap-y-10 xl:grid-cols-2">
        <Blocks project={project} report={report} selected={selected} onSelect={setNode} />
        <Sweep project={project} node={selected} dataKey={dataKey} />
      </div>
      <div className="grid gap-x-12 gap-y-10 xl:grid-cols-2">
        <section className="min-w-0 space-y-3">
          <h2 className="title">Mix-ups in {blockName(selected ?? ROOT_ID).toLowerCase()}</h2>
          {blockReport ? (
            <Confusion report={blockReport} />
          ) : (
            <p className="text-quiet">No test message reaches this block.</p>
          )}
        </section>
        <Kinds report={report} />
      </div>
      <ResultList report={report} source={test_source} />
    </div>
  )
}

const SOURCE: Record<TestSource, string> = {
  project: 'your test set',
  request: 'your test set',
  split: 'a fifth of your training messages, held out because the test set is empty',
}

function Summary({
  report,
  source,
  stale,
}: {
  report: EvalReport
  source: TestSource
  stale: boolean
}) {
  const e = report.end_to_end
  const [cost, setCost] = useState(readCost)
  const figures = [
    { name: 'Right', value: `${e.correct}`, note: 'answered by the classifier' },
    {
      name: 'To the LLM',
      value: `${e.escalated}`,
      note: e.escalated
        ? `${e.escalated_would_be_wrong} would have been mistakes`
        : 'nothing was escalated',
    },
    { name: 'Wrong', value: `${e.wrong}`, note: 'mistakes that got through', bad: e.wrong > 0 },
  ]
  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="headline">
            Handles {percent(e.coverage)} without the LLM
            {e.accuracy_on_handled !== null &&
              (e.wrong === 0
                ? ', all of it right'
                : `, ${percent(e.accuracy_on_handled)} of it right`)}
          </h1>
          <p className="mt-1.5 text-quiet">
            Tested on {e.n} messages from {SOURCE[source]}.
          </p>
          {report.items.length > 0 && report.items.every((i) => i.tags.includes(AI_TAG)) && (
            <p className="mt-1.5 font-medium">
              Tested on AI-written messages only. Real ones are messier, so expect a lower score
              until you{' '}
              <Link className="link" to="/examples">
                add some real test messages
              </Link>
              .
            </p>
          )}
        </div>
        <SaveRun disabled={stale} />
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-line bg-line lg:grid-cols-4">
        {figures.map((f) => (
          <div key={f.name} className="bg-raised px-5 py-4">
            <dt className="font-medium">{f.name}</dt>
            <dd>
              <span
                className={`block text-3xl leading-tight font-semibold tracking-tight tabular-nums ${f.bad ? 'text-danger' : ''}`}
              >
                {f.value}
              </span>
              <span className="text-sm text-quiet">{f.note}</span>
            </dd>
          </div>
        ))}
        <div className="bg-raised px-5 py-4">
          <dt className="font-medium">Cost per million</dt>
          <dd>
            <span className="block text-3xl leading-tight font-semibold tracking-tight tabular-nums">
              {money(e.escalation_rate * 1e6 * cost)}
            </span>
            <label className="flex flex-wrap items-center gap-x-1 text-sm text-quiet">
              not {money(cost * 1e6)}, at $
              <input
                aria-label="Cost of one LLM call in dollars"
                type="number"
                min={0}
                step={0.001}
                defaultValue={cost}
                className="field min-h-7! w-18! px-1.5! py-0! text-sm!"
                onChange={(ev) => {
                  const value = ev.target.valueAsNumber
                  if (!Number.isFinite(value) || value < 0) return
                  setCost(value)
                  try {
                    localStorage.setItem('semclf-cost', String(value))
                  } catch {
                    // Only a convenience, so a refused write is fine.
                  }
                }}
              />
              a call
            </label>
          </dd>
        </div>
      </dl>
    </section>
  )
}

function readCost() {
  try {
    const saved = Number(localStorage.getItem('semclf-cost') ?? NaN)
    if (Number.isFinite(saved) && saved >= 0) return saved
  } catch {
    // Fall through to the default.
  }
  return 0.002
}

function Loading() {
  return (
    <div role="status" className="space-y-6">
      <p className="text-quiet">Training and testing. The first run takes a few seconds.</p>
      <div className="skeleton h-9 max-w-xl" />
      <div className="skeleton h-28" />
      <div className="grid gap-8 xl:grid-cols-2">
        <div className="skeleton h-72" />
        <div className="skeleton h-72" />
      </div>
    </div>
  )
}

/** Saving re-runs the evaluation with timing, so the numbers always match the settings. */
function SaveRun({ disabled }: { disabled: boolean }) {
  const add = useRuns((s) => s.add)
  const count = useRuns((s) => s.runs.length)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<Project | null>(null)
  const [error, setError] = useState<Problem | null>(null)
  const project = useStore((s) => s.project)!

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api.evaluate(project, LATENCY_SAMPLES)
      const { methods, thresholds } = describeSettings(project.nodes)
      add(
        makeRun(
          project,
          res,
          crypto.randomUUID?.() ?? `${Date.now()}`,
          Date.now(),
          `${methods} at ${thresholds}`,
        ),
      )
      setSaved(project)
    } catch (e) {
      setError(toProblem(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="text-right">
      <button
        type="button"
        className="btn btn-main"
        disabled={busy || disabled || saved === project}
        onClick={save}
      >
        {busy ? 'Saving run…' : saved === project ? 'Run saved' : 'Save this run'}
      </button>
      {count > 0 && (
        <Link className="link ml-3" to="/runs">
          Compare runs ({count})
        </Link>
      )}
      {error && <ProblemNote problem={error} />}
    </div>
  )
}

function Blocks({
  project,
  report,
  selected,
  onSelect,
}: {
  project: Project
  report: EvalReport
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  const e = report.end_to_end
  const cell = 'py-1.5 pl-3 text-right tabular-nums'
  const row = (id: string | null, cells: (string | number)[]) => (
    <tr key={id ?? 'all'} className={`border-t border-line ${selected === id ? 'bg-soft' : ''}`}>
      <th scope="row" className="text-left font-medium">
        <button
          type="button"
          aria-pressed={selected === id}
          className="w-full px-2 py-1.5 text-left underline decoration-edge/50 underline-offset-4 hover:decoration-ink"
          onClick={() => onSelect(id)}
        >
          {id === null ? 'Whole tree' : blockName(id)}
        </button>
      </th>
      {cells.map((c, i) => (
        <td key={i} className={`${cell} ${i === cells.length - 1 ? 'pr-2' : ''}`}>
          {c}
        </td>
      ))}
    </tr>
  )
  return (
    <section className="min-w-0 space-y-3">
      <h2 className="title">Blocks</h2>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="text-right align-bottom text-sm text-quiet">
              <th scope="col" className="px-2 text-left font-medium">
                Choose one to inspect
              </th>
              <th scope="col" className="pl-3 font-medium">
                Tested
              </th>
              <th scope="col" className="pl-3 font-medium">
                Best guess right
              </th>
              <th scope="col" className="pl-3 font-medium">
                Sent to LLM
              </th>
              <th scope="col" className="pr-2 pl-3 font-medium">
                Wrong
              </th>
            </tr>
          </thead>
          <tbody>
            {row(null, [
              e.n,
              percent((e.correct + e.escalated_would_be_correct) / e.n),
              e.escalated,
              e.wrong,
            ])}
            {project.nodes.map((n) => {
              const id = nodeId(n.path)
              const r = report.per_node[id]
              return row(id, [
                r?.support ?? 0,
                percent(r?.accuracy),
                e.escalations_by_node[id] ?? 0,
                e.errors_by_node[id] ?? 0,
              ])
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-quiet">
        Each block’s “best guess right” counts only messages that belong there. A mistake in an
        early block carries through, so the whole tree can do worse than its blocks.
      </p>
    </section>
  )
}

function Sweep({
  project,
  node,
  dataKey,
}: {
  project: Project
  node: string | null
  dataKey: string
}) {
  const edit = useStore((s) => s.edit)
  // The curve doesn't depend on the threshold being moved, so dragging won't reload it.
  const held = project.nodes.map((n) => (node && nodeId(n.path) !== node ? n.threshold : null))
  const { data, error } = useKeyed(
    `${dataKey}|${node}|${JSON.stringify(held)}`,
    async (signal) => ({
      node,
      points: (await api.sweep(project, node, signal)).points,
    }),
  )
  const moved = project.nodes.filter((n) => !node || nodeId(n.path) === node)
  const shared = moved.every((n) => n.threshold === moved[0].threshold)
  const value = shared ? moved[0].threshold : null
  const change = (threshold: number) =>
    edit(
      'Change threshold',
      (p) => ({
        ...p,
        nodes: p.nodes.map((n) => (!node || nodeId(n.path) === node ? { ...n, threshold } : n)),
      }),
      { merge: `sweep:${node}` },
    )
  const name = node ? blockName(node) : 'every block'

  return (
    <section className="min-w-0 space-y-3">
      <h2 className="title">Threshold for {name.toLowerCase()}</h2>
      {error && <ProblemNote problem={error} />}
      {data && data.node === node ? (
        <SweepChart points={data.points} threshold={value} onPick={change} />
      ) : (
        !error && <p className="h-64 text-quiet">Trying every threshold…</p>
      )}
      <label className="block">
        <Slider
          aria-label={`Threshold for ${name}`}
          style={{
            // Half a thumb (9px) wider than the plot on each side, so values line up.
            marginLeft: INSET.left - 9,
            width: `calc(100% - ${INSET.left + INSET.right - 18}px)`,
          }}
          value={value ?? 0.5}
          onValue={change}
        />
        <span className="font-medium">
          {value === null
            ? 'Blocks have different thresholds. Moving this sets them all.'
            : `Threshold ${value.toFixed(2)}. Drag the line or the slider.`}
        </span>
      </label>
      <p className="text-sm text-quiet">
        Whole-tree results on the test messages. Picking the best-looking point here fits the
        threshold to them, so real traffic may do worse. “Suggest a threshold” on the{' '}
        <Link className="link" to="/tree">
          Tree page
        </Link>{' '}
        uses training messages instead.
      </p>
    </section>
  )
}

function Kinds({ report }: { report: EvalReport }) {
  const tags = Object.entries(report.by_tag).sort((a, b) => b[1].n - a[1].n)
  if (tags.length < 2)
    return (
      <section className="min-w-0">
        <h2 className="title">Kinds of message</h2>
        <p className="mt-2 text-quiet">
          Tag test messages (typo, sarcasm, another language) by importing JSONL with a “tags” list,
          and this shows which kinds are hardest.
        </p>
      </section>
    )
  return (
    <section className="min-w-0 space-y-3">
      <h2 className="title">Kinds of message</h2>
      <table className="w-full">
        <thead>
          <tr className="text-right text-sm text-quiet">
            <th scope="col" className="text-left font-medium">
              Tag
            </th>
            <th scope="col" className="w-2/5" />
            <th scope="col" className="pl-3 font-medium">
              <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-handled" />
              Right
            </th>
            <th scope="col" className="pl-3 font-medium">
              <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-edge" />
              To LLM
            </th>
            <th scope="col" className="pl-3 font-medium">
              <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-danger" />
              Wrong
            </th>
          </tr>
        </thead>
        <tbody>
          {tags.map(([tag, t]) => (
            <tr key={tag} className="border-t border-line text-right tabular-nums">
              <th scope="row" className="py-1.5 text-left font-medium">
                {tag === 'untagged' ? 'no tag' : pretty(tag)}
              </th>
              <td className="px-3">
                <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                  {t.correct > 0 && <div className="bg-handled" style={{ flex: t.correct }} />}
                  {t.escalated > 0 && <div className="bg-edge" style={{ flex: t.escalated }} />}
                  {t.wrong > 0 && <div className="bg-danger" style={{ flex: t.wrong }} />}
                </div>
              </td>
              <td>{t.correct}</td>
              <td>{t.escalated}</td>
              <td>{t.wrong}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
