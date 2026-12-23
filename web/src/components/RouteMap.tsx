import {
  BaseEdge,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { useEffect, useMemo, useRef } from 'react'
import type { Path, Prediction, Project, Step } from '../api/types'
import { COL, layoutTree } from '../lib/layout'
import { countExamples, findNode, MIN_EXAMPLES, nodeId, pretty, samePath } from '../lib/tree'

const WIDTH = COL - 48
const STEP_DELAY = 0.24

type StopData = {
  name: string
  isBlock: boolean
  count: number
  threshold: number | null
  selected: boolean
  onSelect?: () => void
  step?: Step
  reached: boolean
  dimmed: boolean
  delay: number
  runId: number
}
type StopNode = Node<StopData, 'stop'>
type LineData = { state: 'plain' | 'taken' | 'guess'; delay: number; runId: number }
type LineEdge = Edge<LineData, 'line'>

function Stop({ data }: NodeProps<StopNode>) {
  const { isBlock, step, reached, selected, onSelect, count } = data
  const escalated = step?.escalated
  const tone = escalated
    ? 'border-exit bg-white'
    : reached
      ? 'border-route bg-route text-white'
      : isBlock
        ? 'border-ink bg-white'
        : 'border-line bg-white'
  const shape = isBlock ? 'min-h-11 rounded-md border-[3px]' : 'min-h-8 rounded-full border-2'
  const className = `relative flex w-full items-center justify-between gap-2 px-3 text-left leading-tight transition-opacity ${shape} ${tone} ${
    selected ? 'bg-sign!' : ''
  } ${data.dimmed ? 'opacity-55' : ''}`
  const body = (
    <>
      <span className="truncate font-medium">{data.name}</span>
      {step ? (
        <span className="shrink-0 font-semibold tabular-nums">{step.confidence.toFixed(2)}</span>
      ) : (
        !reached && (
          <span
            className={`shrink-0 text-sm tabular-nums ${
              !isBlock && count < MIN_EXAMPLES ? 'font-semibold text-exit' : 'text-quiet'
            } ${selected ? 'text-ink!' : ''}`}
            title={isBlock ? 'Confidence threshold' : 'Training messages'}
          >
            {isBlock ? `≥ ${data.threshold?.toFixed(2)}` : count}
          </span>
        )
      )}
    </>
  )
  return (
    <>
      <Handle type="target" position={Position.Left} className="opacity-0" />
      {onSelect ? (
        <button type="button" className={className} aria-pressed={selected} onClick={onSelect}>
          {body}
        </button>
      ) : (
        <div className={className}>{body}</div>
      )}
      {escalated && (
        <div
          key={data.runId}
          className="arrive absolute top-full left-5 border-l-[5px] border-exit pt-2"
          style={{ animationDelay: `${data.delay}s` }}
        >
          <span className="block rounded-r bg-exit px-2 text-sm font-semibold whitespace-nowrap text-white">
            Ask the LLM
          </span>
        </div>
      )}
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </>
  )
}

function Line({ data, ...p }: EdgeProps<LineEdge>) {
  const [path] = getSmoothStepPath({ ...p, borderRadius: 14 })
  return (
    <>
      <BaseEdge path={path} style={{ stroke: 'var(--color-line)', strokeWidth: 4 }} />
      {data?.state === 'taken' && (
        <path
          key={data.runId}
          d={path}
          pathLength={1}
          fill="none"
          stroke="var(--color-route)"
          strokeWidth={7}
          className="route-line"
          style={{ animationDelay: `${data.delay}s` }}
        />
      )}
      {data?.state === 'guess' && (
        <path
          d={path}
          fill="none"
          stroke="var(--color-exit)"
          strokeWidth={4}
          strokeDasharray="3 7"
        />
      )}
    </>
  )
}

const nodeTypes = { stop: Stop }
const edgeTypes = { line: Line }

interface Props {
  project: Project
  selected?: Path | null
  onSelect?: (path: Path) => void
  prediction?: Prediction | null
  /** Increases with every new message, to replay the route. */
  runId?: number
}

function Map({ project, selected, onSelect, prediction, runId = 0 }: Props) {
  const flow = useReactFlow()
  const box = useRef<HTMLDivElement>(null)

  const { nodes, edges } = useMemo(() => {
    const counts = countExamples(project.examples)
    const steps = new globalThis.Map(prediction?.trace.map((s) => [s.node_id, s]))
    const taken = prediction?.path ?? []
    const nodes: StopNode[] = []
    const edges: LineEdge[] = []
    for (const { path, isBlock, x, y } of layoutTree(project)) {
      const id = nodeId(path)
      const parent = path.slice(0, -1)
      const depth = path.length
      const step = steps.get(id)
      const reached = depth > 0 && depth <= taken.length && samePath(taken.slice(0, depth), path)
      const onRoute = reached || !!step
      nodes.push({
        id,
        type: 'stop',
        position: { x, y },
        origin: [0, 0.5],
        width: WIDTH,
        height: isBlock ? 44 : 32,
        style: { pointerEvents: 'all' },
        data: {
          name: depth ? pretty(path[depth - 1]) : 'Message',
          isBlock,
          count: counts.get(id) ?? 0,
          threshold: findNode(project, path)?.threshold ?? null,
          selected: !!selected && samePath(selected, path),
          onSelect: onSelect && (() => onSelect(path)),
          step,
          reached: onRoute && !step?.escalated,
          dimmed: !!prediction && !onRoute,
          delay: depth * STEP_DELAY,
          runId,
        },
      })
      if (!depth) continue
      const from = steps.get(nodeId(parent))
      const guess = !!from?.escalated && from.label === path[depth - 1]
      edges.push({
        id: `to:${id}`,
        type: 'line',
        source: nodeId(parent),
        target: id,
        zIndex: reached || guess ? 1 : 0,
        data: {
          state: reached ? 'taken' : guess ? 'guess' : 'plain',
          delay: (depth - 1) * STEP_DELAY,
          runId,
        },
      })
    }
    return { nodes, edges }
  }, [project, selected, onSelect, prediction, runId])

  // Keep the whole tree in view when its shape or the window changes.
  const shape = nodes.map((n) => n.id).join()
  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(() => void flow.fitView({ padding: 0.04, maxZoom: 1.1 }))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [flow, shape])

  return (
    <div ref={box} className="h-full w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        preventScrolling={false}
        minZoom={0.3}
        maxZoom={1.6}
        fitView
        fitViewOptions={{ padding: 0.04, maxZoom: 1.1 }}
        aria-label="Classifier tree"
      >
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
    </div>
  )
}

export const RouteMap = (props: Props) => (
  <ReactFlowProvider>
    <Map {...props} />
  </ReactFlowProvider>
)
