import { useId, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { projectList, useStore } from '../store/project'

const GAP = 6

/** The open project's name, and a menu of the others. */
export function ProjectSwitcher() {
  const { project, projectId, projects } = useStore(
    useShallow(({ project, projectId, projects }) => ({ project, projectId, projects })),
  )
  const open = useStore((s) => s.open)
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const name = project?.name || 'Untitled project'

  /** Opens towards the side with more room, whether the button is at the top or the bottom. */
  const place = () => {
    const from = button.current!.getBoundingClientRect()
    const style = menu.current!.style
    const above = from.top > window.innerHeight / 2
    style.left = `${from.left}px`
    style.top = above ? 'auto' : `${from.bottom + GAP}px`
    style.bottom = above ? `${window.innerHeight - from.top + GAP}px` : 'auto'
    style.maxHeight = `${(above ? from.top : window.innerHeight - from.bottom) - 2 * GAP}px`
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label={`Project: ${name}. Switch project`}
        title={name}
        className="flex min-h-10 w-full items-center gap-1 rounded-lg px-2 text-left font-semibold hover:bg-line/50"
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="size-4 shrink-0 text-quiet"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 6 3-3 3 3M5 10l3 3 3-3" />
        </svg>
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        aria-label="Projects"
        onBeforeToggle={(e) => e.newState === 'open' && place()}
        className="fixed right-auto m-0 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-line bg-raised p-1.5 text-ink shadow-float"
      >
        <ul>
          {projectList({ project, projectId, projects }).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                aria-current={p.id === projectId || undefined}
                className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-line/50 aria-[current]:bg-soft aria-[current]:font-semibold"
                onClick={() => {
                  menu.current?.hidePopover()
                  open(p.id)
                }}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">
                  {p.project.name || 'Untitled project'}
                </span>
                <span className="text-sm font-normal text-quiet tabular-nums">
                  {p.project.examples.length}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <Link
          to="/projects"
          className="mt-1 flex min-h-10 items-center rounded-lg border-t border-line px-2.5 font-medium text-quiet hover:text-ink"
          onClick={() => menu.current?.hidePopover()}
        >
          All projects, open or add
        </Link>
      </div>
    </>
  )
}
