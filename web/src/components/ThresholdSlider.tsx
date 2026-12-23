import type { Path } from '../api/types'
import { findNode, nodeId, updateNode } from '../lib/tree'
import { useStore } from '../store/project'
import { Slider } from './ui'

export function ThresholdSlider({ path }: { path: Path }) {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const node = findNode(project, path)
  if (!node) return null
  return (
    <label className="block">
      <span className="flex justify-between font-medium">
        Threshold <output className="tabular-nums">{node.threshold.toFixed(2)}</output>
      </span>
      <Slider
        value={node.threshold}
        onValue={(threshold) =>
          edit('Change threshold', (p) => updateNode(p, path, { threshold }), {
            merge: `threshold:${nodeId(path)}`,
          })
        }
      />
    </label>
  )
}
