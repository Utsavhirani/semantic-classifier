import {
  BaseEdge,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Path, Prediction, Project, Step } from '../api/types'
import { layoutTree, STOP_WIDTH } from '../lib/layout'
import { countExamples, findNode, MIN_EXAMPLES, nodeId, pretty, samePath } from '../lib/tree'
import { TreeOutline } from './TreeOutline'

const STEP_DELAY = 0.24
/** Below this zoom the names are too small to read, so the outline is shown instead. */
const MIN_READABLE = 0.7
const FIT = { padding: 0.03, maxZoom: 1.05 }

type StopData = {
  name: string
  isBlock: boolean
  count: number
  threshold: number | null
  selected: boolean
  onSelect?: () => void
  step?: Step
  reached: boolean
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
    ? 'border-danger bg-raised text-danger shadow-[inset_0_0_0_1px_var(--danger)]'
    : reached
      ? 'border-accent bg-accent text-on-accent'
      : selected
        ? 'border-accent bg-soft shadow-[inset_0_0_0_1px_var(--accent)]'
        : isBlock
          ? 'border-edge/70 bg-raised'
          : 'border-line bg-raised text-quiet'
  const className = `flex h-full w-full items-center justify-between gap-2 rounded-[10px] border px-3 text-left leading-tight ${tone} ${
    onSelect && !selected ? 'hover:border-accent' : ''
  }`
  const few = !isBlock && count < MIN_EXAMPLES
  const body = (
    <>
      <span className={`truncate ${reached || isBlock ? 'font-semibold' : 'font-medium'}`}>
        {data.name}
      </span>
      {step ? (
        <span className="shrink-0 font-semibold tabular-nums">{step.confidence.toFixed(2)}</span>
      ) : (
        onSelect && (
          <span
            className={`shrink-0 text-[13px] tabular-nums ${few ? 'font-semibold text-danger' : 'text-quiet'}`}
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
        <button
          type="button"
          className={className}
          title={data.name}
          aria-pressed={selected}
          onClick={onSelect}
        >
          {body}
        </button>
      ) : (
        <div className={className} title={data.name}>
          {body}
        </div>
      )}
      {escalated && (
        <span
          key={data.runId}
          className="arrive absolute top-full left-2 mt-1 rounded-md bg-danger px-2 py-0.5 text-[13px] font-semibold whitespace-nowrap text-on-accent"
          style={{ animationDelay: `${data.delay}s` }}
        >
          Ask the LLM
        </span>
      )}
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </>
  )
}

function Line({ data, ...p }: EdgeProps<LineEdge>) {
  const [path] = getBezierPath(p)
  return (
    <>
      <BaseEdge
        path={path}
        style={{ stroke: 'color-mix(in srgb, var(--edge) 50%, var(--page))', strokeWidth: 1.5 }}
      />
      {data?.state === 'taken' && (
        <path
          key={data.runId}
          d={path}
          pathLength={1}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={3}
          className="route-line"
          style={{ animationDelay: `${data.delay}s` }}
        />
      )}
      {data?.state === 'guess' && (
        <path d={path} fill="none" stroke="var(--danger)" strokeWidth={2} strokeDasharray="4 5" />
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
  /** Changes with every new message, to replay the route. */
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
      nodes.push({
        id,
        type: 'stop',
        position: { x, y },
        origin: [0, 0.5],
        width: STOP_WIDTH,
        height: isBlock ? 40 : 34,
        style: { pointerEvents: 'all' },
        data: {
          name: depth ? pretty(path[depth - 1]) : 'Message',
          isBlock,
          count: counts.get(id) ?? 0,
          threshold: findNode(project, path)?.threshold ?? null,
          selected: !!selected && samePath(selected, path),
          onSelect: onSelect && (() => onSelect(path)),
          step,
          reached: (reached || !!step) && !step?.escalated,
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
    const observer = new ResizeObserver(() => void flow.fitView(FIT))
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
        fitViewOptions={FIT}
        aria-label="Classifier tree"
      >
        <Controls showInteractive={false} position="bottom-left" fitViewOptions={FIT} />
      </ReactFlow>
    </div>
  )
}

export function RouteMap({ className = '', ...props }: Props & { className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = box.current!
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const mapWidth = useMemo(
    () => Math.max(...layoutTree(props.project).map((s) => s.x)) + STOP_WIDTH,
    [props.project],
  )
  return (
    <div ref={box} className="min-w-0 self-stretch">
      {width > 0 &&
        (width < mapWidth * MIN_READABLE ? (
          <TreeOutline {...props} />
        ) : (
          <div className={className}>
            <ReactFlowProvider>
              <Map {...props} />
            </ReactFlowProvider>
          </div>
        ))}
    </div>
  )
}
