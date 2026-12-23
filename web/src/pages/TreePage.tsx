import { useCallback, useState } from 'react'
import type { Path } from '../api/types'
import { RouteMap } from '../components/RouteMap'
import { StopPanel } from '../components/StopPanel'
import { findNode, nodeId } from '../lib/tree'
import { useStore } from '../store/project'

export function TreePage() {
  const project = useStore((s) => s.project)!
  const [picked, setPicked] = useState<Path>([])
  const select = useCallback((path: Path) => setPicked(path), [])
  // Undo can remove the selected stop, so fall back to its closest surviving parent.
  let path = picked
  while (
    path.length &&
    !findNode(project, path.slice(0, -1))?.labels.includes(path[path.length - 1])
  )
    path = path.slice(0, -1)

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="h-80 sm:h-[60vh] lg:sticky lg:top-5 lg:h-[calc(100vh-8rem)]">
        <RouteMap project={project} selected={path} onSelect={select} />
      </div>
      <StopPanel key={nodeId(path)} path={path} onMove={select} />
    </div>
  )
}
