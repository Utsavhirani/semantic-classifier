// Saved evaluation runs: what was tested, with which settings, and how it did.

import type {
  EndToEnd,
  EvaluateResponse,
  Example,
  NodeConfig,
  Project,
  TestSource,
} from '../api/types'
import { nodeId, samePath } from './tree'

export interface Run {
  id: string
  at: number
  name: string
  embedder: string
  nodes: NodeConfig[]
  trainingCount: number
  /** Identifies the test messages. Only runs with the same key are comparable. */
  testKey: string
  testSource: TestSource
  endToEnd: EndToEnd
  blocks: Record<string, { accuracy: number; escalation_rate: number }>
  latencyMs: number | null
}

function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0
  return h.toString(36)
}

export const testKey = (messages: Pick<Example, 'text' | 'path'>[]) =>
  hash(JSON.stringify(messages.map((m) => [m.text, m.path])))

export function makeRun(
  project: Project,
  res: EvaluateResponse,
  id: string,
  at: number,
  name: string,
): Run {
  const { report } = res
  const tested = report.items.map((i) => ({ text: i.text, path: i.gold }))
  return {
    id,
    at,
    name,
    embedder: project.embedder.kind === 'hashing' ? 'Word matching' : project.embedder.model,
    nodes: project.nodes,
    trainingCount: project.examples.length - (res.test_source === 'split' ? tested.length : 0),
    testKey: testKey(tested),
    testSource: res.test_source,
    endToEnd: report.end_to_end,
    blocks: Object.fromEntries(
      Object.entries(report.per_node).map(([id, r]) => [
        id,
        { accuracy: r.accuracy, escalation_rate: r.escalation_rate },
      ]),
    ),
    latencyMs: report.latency?.p50_ms ?? null,
  }
}

/** One value when all blocks share it, otherwise a range or list. */
export function describeSettings(nodes: NodeConfig[]) {
  const methods = [...new Set(nodes.map((n) => n.method))]
  const thresholds = nodes.map((n) => n.threshold)
  const low = Math.min(...thresholds).toFixed(2)
  const high = Math.max(...thresholds).toFixed(2)
  return { methods: methods.join(', '), thresholds: low === high ? low : `${low} to ${high}` }
}

const sameTree = (a: NodeConfig[], b: NodeConfig[]) =>
  a.length === b.length &&
  a.every((n) => {
    const other = b.find((m) => samePath(m.path, n.path))
    return (
      other &&
      other.labels.length === n.labels.length &&
      n.labels.every((l) => other.labels.includes(l))
    )
  })

/** A run's settings can be reused while the project still has the same labels. */
export const canReuse = (project: Project, run: Run) => sameTree(project.nodes, run.nodes)

/** Bring back methods, thresholds and confidence. Messages are left as they are. */
export function reuseSettings(project: Project, run: Run): Project {
  if (!canReuse(project, run)) return project
  return {
    ...project,
    nodes: project.nodes.map((n) => {
      const saved = run.nodes.find((m) => samePath(m.path, n.path))!
      const { method, threshold, confidence, params } = saved
      return { ...n, method, threshold, confidence, params }
    }),
  }
}

export const blockIds = (runs: Run[]) => [
  ...new Set(runs.flatMap((r) => r.nodes.map((n) => nodeId(n.path)))),
]
