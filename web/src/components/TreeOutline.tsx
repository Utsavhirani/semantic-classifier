import type { ReactNode } from 'react'
import type { Path, Prediction, Project } from '../api/types'
import {
  countExamples,
  findNode,
  MIN_EXAMPLES,
  nodeId,
  pretty,
  ROOT_ID,
  samePath,
  startsWith,
} from '../lib/tree'

interface Props {
  project: Project
  selected?: Path | null
  onSelect?: (path: Path) => void
  prediction?: Prediction | null
}

/** The tree as an indented list, for when there is no room to read the map. */
export function TreeOutline({ project, selected, onSelect, prediction }: Props) {
  const counts = countExamples(project.examples)
  const taken = prediction?.path ?? []

  const stop = (path: Path): ReactNode => {
    const id = nodeId(path)
    const node = findNode(project, path)
    const reached = path.length > 0 && startsWith(taken, path)
    const step = prediction?.trace.find((s) => s.node_id === id)
    const on = selected && samePath(selected, path)
    const tone = step?.escalated
      ? 'border-danger text-danger'
      : reached || step
        ? 'border-accent bg-accent text-on-accent'
        : on
          ? 'border-accent bg-soft'
          : 'border-line bg-raised'
    const count = counts.get(id) ?? 0
    const few = !node && count < MIN_EXAMPLES
    const body = (
      <>
        <span className={node ? 'font-semibold' : 'font-medium'}>
          {id === ROOT_ID ? 'Message' : pretty(path[path.length - 1])}
        </span>
        <span className="text-sm tabular-nums">
          {step
            ? `${step.confidence.toFixed(2)}${step.escalated ? ', ask the LLM' : ''}`
            : onSelect &&
              (node ? (
                `≥ ${node.threshold.toFixed(2)}`
              ) : (
                <span className={few ? 'font-semibold text-danger' : ''}>{count}</span>
              ))}
        </span>
      </>
    )
    const className = `flex min-h-11 w-full items-center justify-between gap-3 rounded-[10px] border px-3 text-left ${tone}`
    return (
      <li key={id}>
        {onSelect ? (
          <button
            type="button"
            className={className}
            aria-pressed={!!on}
            onClick={() => onSelect(path)}
          >
            {body}
          </button>
        ) : (
          <div className={className}>{body}</div>
        )}
        {node && (
          <ul className="mt-1.5 ml-3 space-y-1.5 border-l border-line pl-3">
            {node.labels.map((label) => stop([...path, label]))}
          </ul>
        )}
      </li>
    )
  }
  return (
    <ul aria-label="Classifier tree" data-testid="outline">
      {stop([])}
    </ul>
  )
}
