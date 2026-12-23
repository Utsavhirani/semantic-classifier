// Left-to-right tree layout: one row per leaf, each block centred on its children.

import type { Path, Project } from '../api/types'
import { findNode } from './tree'

export const COL = 230
export const STOP_WIDTH = 190
export const ROW = 50

export interface Placed {
  path: Path
  isBlock: boolean
  x: number
  /** Vertical centre. */
  y: number
}

export function layoutTree(project: Project): Placed[] {
  const out: Placed[] = []
  let row = 0
  const place = (path: Path): number => {
    const node = findNode(project, path)
    let y: number
    if (node) {
      const ys = node.labels.map((label) => place([...path, label]))
      y = (ys[0] + ys[ys.length - 1]) / 2
    } else y = row++ * ROW
    out.push({ path, isBlock: !!node, x: path.length * COL, y })
    return y
  }
  place([])
  return out
}

/** Space beside the threshold chart's plot. The slider below it uses the same insets. */
export const CHART_INSET = { left: 44, right: 14 }
