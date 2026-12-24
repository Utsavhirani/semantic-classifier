import {
  Component,
  useEffect,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import type { Path } from '../api/types'
import { nodeId, prettyPath } from '../lib/tree'
import { toProblem, type Problem } from '../store/project'
import { useToast } from '../store/toast'

export function ProblemNote({
  problem,
  action,
  onRetry,
}: {
  problem: Problem
  action?: ReactNode
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="rounded-[14px] border border-danger/40 bg-danger-soft px-5 py-4">
      <p className="font-semibold text-danger">{problem.message}</p>
      {problem.problems.length > 0 && (
        <ul className="mt-1.5 list-disc pl-5">
          {problem.problems.slice(0, 8).map((p, i) => (
            <li key={i}>{p}</li>
          ))}
          {problem.problems.length > 8 && <li>and {problem.problems.length - 8} more</li>}
        </ul>
      )}
      {(action || onRetry) && (
        <div className="mt-3 flex flex-wrap gap-3">
          {onRetry && (
            <button type="button" className="btn" onClick={onRetry}>
              Try again
            </button>
          )}
          {action}
        </div>
      )}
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
      <span className="mb-1.5 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-sm text-quiet">{hint}</span>}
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

/** A 0 to 1 slider. */
export function Slider({
  value,
  onValue,
  className = '',
  style,
  ...rest
}: {
  value: number
  onValue: (value: number) => void
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <input
      type="range"
      min={0}
      max={1}
      step={0.01}
      value={value}
      className={`slider block w-full ${className}`}
      // The fill ends under the middle of the thumb, which stays 9px inside each end.
      style={{ '--fill': `calc(9px + ${value} * (100% - 18px))`, ...style } as CSSProperties}
      onChange={(e) => onValue(Number(e.target.value))}
      {...rest}
    />
  )
}

/** One choice out of a few, shown as joined buttons. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { id: T; name: string }[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    <fieldset className="grid auto-cols-fr grid-flow-col gap-1 rounded-[10px] bg-side p-1 ring-1 ring-line ring-inset">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label
          key={o.id}
          className="flex min-h-9 cursor-pointer items-center justify-center rounded-md px-3 font-medium text-quiet hover:text-ink has-checked:bg-raised has-checked:text-ink has-checked:ring-1 has-checked:ring-line has-focus-visible:outline-2 has-focus-visible:outline-accent"
        >
          <input
            type="radio"
            className="sr-only"
            name={label}
            checked={value === o.id}
            onChange={() => onChange(o.id)}
          />
          {o.name}
        </label>
      ))}
    </fieldset>
  )
}

export function FileButton({
  accept,
  multiple,
  onFiles,
  children,
}: {
  accept: string
  multiple?: boolean
  onFiles: (files: File[]) => void
  children: ReactNode
}) {
  return (
    <label className="btn cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
      {children}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          // Lets the same file be chosen again after it is corrected.
          e.target.value = ''
          if (files.length) onFiles(files)
        }}
      />
    </label>
  )
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={`size-4 shrink-0 text-quiet transition-transform ${open ? 'rotate-90' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 4 4 4-4 4" />
    </svg>
  )
}

/** Says what just changed and offers to take it back. */
export function Toaster() {
  const { toast, dismiss } = useToast()
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!toast || held) return
    const timer = setTimeout(dismiss, 6000)
    return () => clearTimeout(timer)
  }, [toast, held, dismiss])
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center"
    >
      {toast && (
        <div
          key={toast.id}
          className="arrive pointer-events-auto flex min-h-12 max-w-full items-center gap-2 rounded-xl bg-ink py-1 pr-1.5 pl-4 text-page shadow-float"
          onMouseEnter={() => setHeld(true)}
          onMouseLeave={() => setHeld(false)}
        >
          <span className="min-w-0 py-1.5 break-words">{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              className="min-h-9 rounded-lg px-3 font-semibold underline underline-offset-4 focus-visible:outline-page"
              onClick={() => {
                toast.undo?.()
                setHeld(false)
              }}
            >
              Undo
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            className="grid size-9 shrink-0 place-items-center rounded-lg focus-visible:outline-page"
            onClick={() => {
              dismiss()
              setHeld(false)
            }}
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className="size-4"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}

/** Keeps a crash on one page from taking the whole app down. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown error') }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <ProblemNote
        problem={{
          message: 'This page stopped working. Your project is still saved.',
          problems: [toProblem(this.state.error).message],
        }}
        onRetry={() => this.setState({ error: null })}
        action={
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload the app
          </button>
        }
      />
    )
  }
}
