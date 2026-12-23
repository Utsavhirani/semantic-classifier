import type { NodeReport } from '../api/types'
import { percent } from '../lib/format'
import { pretty } from '../lib/tree'

export function Confusion({ report }: { report: NodeReport }) {
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-0.5 text-sm">
        <caption className="mb-2 text-left text-quiet">
          Rows are the right label, columns are what the block chose. Thresholds are ignored.
        </caption>
        <thead>
          <tr>
            <td />
            {report.labels.map((l) => (
              <th key={l} scope="col" className="px-1 pb-1 align-bottom font-medium">
                <span className="block max-w-24 min-w-14 leading-tight break-words">
                  {pretty(l)}
                </span>
              </th>
            ))}
            <th scope="col" className="px-2 pb-1 align-bottom font-medium">
              Found
            </th>
          </tr>
        </thead>
        <tbody>
          {report.labels.map((label, r) => {
            const total = report.confusion[r].reduce((a, b) => a + b, 0)
            return (
              <tr key={label}>
                <th scope="row" className="pr-2 text-left font-medium whitespace-nowrap">
                  {pretty(label)}
                </th>
                {report.confusion[r].map((count, c) => {
                  const share = total ? count / total : 0
                  return (
                    <td
                      key={c}
                      title={`${count} of ${total} “${pretty(label)}” messages were sorted as “${pretty(report.labels[c])}”`}
                      className={`h-10 text-center tabular-nums ${r === c ? 'font-semibold' : ''} ${
                        share > 0.5 ? 'text-white' : count ? '' : 'text-quiet'
                      }`}
                      style={{
                        background: `color-mix(in oklab, var(--color-handled) ${
                          count ? 12 + share * 88 : 0
                        }%, var(--color-ground))`,
                      }}
                    >
                      {count}
                    </td>
                  )
                })}
                <td className="px-2 text-right tabular-nums">
                  {total ? percent(report.per_label[label].recall, 0) : 'none tested'}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
