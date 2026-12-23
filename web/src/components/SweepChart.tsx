import type { PointerEvent } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { SweepPoint } from '../api/types'
import { percent } from '../lib/format'
import { CHART_INSET as INSET } from '../lib/layout'

const HANDLED = 'var(--color-handled)'
const ACCURACY = 'var(--color-accuracy)'
const SERIES = [
  { key: 'coverage', name: 'Handled without the LLM', color: HANDLED },
  { key: 'accuracy_on_handled', name: 'Right, of those handled', color: ACCURACY },
] as const

function Tip({
  active,
  payload,
}: {
  active?: boolean
  payload?: readonly { payload?: SweepPoint }[]
}) {
  const p = payload?.[0]?.payload
  if (!active || !p) return null
  return (
    <div className="rounded border border-line bg-white px-3 py-2 text-sm shadow">
      <p className="font-medium">Threshold {p.threshold.toFixed(2)}</p>
      {SERIES.map((s) => (
        <p key={s.key} className="flex items-center gap-2">
          <span className="h-0.5 w-3" style={{ background: s.color }} />
          {s.name}: <strong className="tabular-nums">{percent(p[s.key])}</strong>
        </p>
      ))}
    </div>
  )
}

export function SweepChart({
  points,
  threshold,
  onPick,
}: {
  points: SweepPoint[]
  threshold: number | null
  onPick: (threshold: number) => void
}) {
  const ticks = [0, 0.25, 0.5, 0.75, 1]
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - box.left - INSET.left) / (box.width - INSET.left - INSET.right)
    onPick(Math.round(Math.min(1, Math.max(0, x)) * 100) / 100)
  }
  return (
    <figure>
      <figcaption className="mb-2 flex flex-wrap gap-x-5 text-sm">
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-2">
            <span className="h-0.5 w-5" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </figcaption>
      {/* Drag anywhere on the plot to move the line. The slider below does the same by keyboard. */}
      <div
        className="h-64 cursor-ew-resize touch-pan-y select-none"
        data-testid="sweep"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pick(e)
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && pick(e)}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: INSET.right, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-ground)" />
            <XAxis
              dataKey="threshold"
              type="number"
              domain={[0, 1]}
              ticks={ticks}
              tickLine={false}
              stroke="var(--color-line)"
              tick={{ fill: 'var(--color-quiet)', fontSize: 13 }}
            />
            <YAxis
              width={INSET.left}
              domain={[0, 1]}
              ticks={ticks}
              tickFormatter={(v: number) => percent(v, 0)}
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--color-quiet)', fontSize: 13 }}
            />
            <Tooltip content={Tip} isAnimationActive={false} />
            {threshold !== null && (
              <ReferenceLine x={threshold} stroke="var(--color-ink)" strokeWidth={2} />
            )}
            {SERIES.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  )
}
