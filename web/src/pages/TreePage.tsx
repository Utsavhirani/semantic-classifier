import { useCallback, useRef, useState } from 'react'
import type { Path } from '../api/types'
import { RouteMap } from '../components/RouteMap'
import { StopPanel } from '../components/StopPanel'
import { findNode, nodeId } from '../lib/tree'
import { useStore } from '../store/project'

export function TreePage() {
  const project = useStore((s) => s.project)!
  const [picked, setPicked] = useState<Path>([])
  const panel = useRef<HTMLDivElement>(null)
  const move = useCallback((path: Path) => setPicked(path), [])
  const select = useCallback((path: Path) => {
    setPicked(path)
    // On narrow screens the settings sit below the tree, out of sight.
    if (window.matchMedia('(max-width: 1023px)').matches)
      requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }))
  }, [])
  // Undo can remove the selected stop, so fall back to its closest surviving parent.
  let path = picked
  while (
    path.length &&
    !findNode(project, path.slice(0, -1))?.labels.includes(path[path.length - 1])
  )
    path = path.slice(0, -1)

  return (
    <>
      <h1 className="sr-only">Tree</h1>
      <div className="grid gap-6 lg:items-start lg:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_21rem]">
        <RouteMap
          className="h-[60vh] lg:sticky lg:top-6 lg:h-[calc(100vh-3rem)]"
          project={project}
          selected={path}
          onSelect={select}
        />
        <div ref={panel} className="scroll-mt-4">
          <StopPanel key={nodeId(path)} path={path} onMove={move} />
        </div>
      </div>
    </>
  )
}
