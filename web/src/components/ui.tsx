import type { ReactNode } from 'react'
import type { Path } from '../api/types'
import { nodeId, prettyPath } from '../lib/tree'
import type { Problem } from '../store/project'

export function ProblemNote({ problem, action }: { problem: Problem; action?: ReactNode }) {
  return (
    <div role="alert" className="rounded border-l-4 border-exit bg-white px-4 py-3">
      <p className="font-medium text-exit">{problem.message}</p>
      {problem.problems.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {problem.problems.slice(0, 8).map((p, i) => (
            <li key={i}>{p}</li>
          ))}
          {problem.problems.length > 8 && <li>and {problem.problems.length - 8} more</li>}
        </ul>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-quiet">{hint}</span>}
    </label>
  )
}

export function LeafSelect({
  leaves,
  value,
  onChange,
  label,
  className = '',
}: {
  leaves: Path[]
  value: Path | null
  onChange: (path: Path) => void
  label: string
  className?: string
}) {
  return (
    <select
      aria-label={label}
      className={`field ${className}`}
      value={value ? nodeId(value) : ''}
      onChange={(e) => {
        const leaf = leaves.find((l) => nodeId(l) === e.target.value)
        if (leaf) onChange(leaf)
      }}
    >
      {!value && <option value="">Choose a label</option>}
      {leaves.map((l) => (
        <option key={nodeId(l)} value={nodeId(l)}>
          {prettyPath(l)}
        </option>
      ))}
    </select>
  )
}
