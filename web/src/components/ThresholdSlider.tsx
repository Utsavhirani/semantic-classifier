import type { Path } from '../api/types'
import { findNode, nodeId, updateNode } from '../lib/tree'
import { useStore } from '../store/project'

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
      <input
        type="range"
        className="w-full"
        min={0}
        max={1}
        step={0.01}
        value={node.threshold}
        onChange={(e) =>
          edit(
            'Change threshold',
            (p) => updateNode(p, path, { threshold: Number(e.target.value) }),
            `threshold:${nodeId(path)}`,
          )
        }
      />
    </label>
  )
}
