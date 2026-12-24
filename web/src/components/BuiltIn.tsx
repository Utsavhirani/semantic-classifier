import { useEffect, useMemo, useState } from 'react'
import { planText, readPlan, readReply, type Mode } from '../lib/drafting'
import { nodeId } from '../lib/tree'
import { pending, unfiled, useAi } from '../store/ai'
import { useDraft } from '../store/draft'
import { Field, ProblemNote } from './ui'

/** Writes drafts with the user's own API key, one step at a time. */
export function BuiltIn({ mode, blocked }: { mode: Mode; blocked: string | null }) {
  const { key, run, error, askQuestions, suggestLabels, writeMessages, checkFiling, stop } = useAi()
  const { brief, setBrief } = useDraft()
  const { replies } = useDraft((s) => s.work[mode])
  const started = replies.some((r) => r.trim())
  const planning = mode === 'create' && !started
  if (!key) return <Connect />

  const requests = planning ? 1 : pending(mode).length
  const asking = planning && !brief.details.length
  const checks = !planning && !requests ? unfiled(mode).length : 0
  const start = () =>
    void (asking
      ? askQuestions()
      : planning
        ? suggestLabels()
        : checks
          ? checkFiling(mode)
          : writeMessages(mode))
  const written = replies.some((r) => readReply(r).messages.length > 0)
  return (
    <div className="space-y-4">
      {mode === 'create' && started && !written && <Plan locked={run !== null} />}
      {planning && !asking && <Questions locked={run !== null} />}
      {run ? (
        <Progress mode={mode} onStop={stop} />
      ) : (
        (requests > 0 || checks > 0) && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className={checks ? 'btn' : 'btn btn-main'}
                disabled={blocked !== null}
                onClick={start}
              >
                {asking
                  ? 'Ask me questions first'
                  : planning
                    ? 'Suggest labels'
                    : checks
                      ? 'Double-check the labels'
                      : written
                        ? 'Write what’s missing'
                        : 'Write messages'}
              </button>
              {planning && (
                <button
                  type="button"
                  className="btn"
                  disabled={blocked !== null}
                  onClick={() => (asking ? void suggestLabels() : setBrief({ details: [] }))}
                >
                  {asking ? 'Skip to the labels' : 'Remove the questions'}
                </button>
              )}
            </div>
            <p className="text-sm text-quiet">
              {blocked ??
                (asking
                  ? 'A few answers about what your bot does lead to better labels.'
                  : checks
                    ? `The AI files every message again without seeing its label, and you review where it disagrees. Takes ${checks} ${checks === 1 ? 'request' : 'requests'}.`
                    : planning
                      ? 'You review the labels before any message is written.'
                      : `Takes ${requests} ${requests === 1 ? 'request' : 'requests'}. A free Groq key allows 100 a day and about 70 messages a minute, so this may pause and continue on its own.`)}
            </p>
          </div>
        )
      )}
      {error?.mode === mode && (
        <ProblemNote
          problem={{
            message: error.message,
            problems: written ? ['Everything written so far is kept below.'] : [],
          }}
        />
      )}
      <Connection />
    </div>
  )
}

/** What the AI wants to know, with its guesses filled in for the user to correct. */
function Questions({ locked }: { locked: boolean }) {
  const { brief, setBrief } = useDraft()
  return (
    <fieldset disabled={locked} className="space-y-4">
      <legend className="font-medium">Check the answers</legend>
      <p className="text-sm text-quiet">
        These answers are the AI’s guesses. Correct them, because the labels depend on them. Empty
        answers are ignored.
      </p>
      {brief.details.map((d, i) => (
        <Field key={i} label={d.question}>
          <textarea
            className="field"
            rows={2}
            value={d.answer}
            onChange={(e) =>
              setBrief({
                details: brief.details.map((o, j) =>
                  j === i ? { ...o, answer: e.target.value } : o,
                ),
              })
            }
          />
        </Field>
      ))}
    </fieldset>
  )
}

function Connect() {
  const setKey = useAi((s) => s.setKey)
  const [key, setText] = useState('')
  const [remember, setRemember] = useState(false)
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        setKey(key, remember)
      }}
    >
      <Field
        label="Groq API key"
        hint={
          <>
            Free from{' '}
            <a
              className="link"
              href="https://console.groq.com/keys"
              target="_blank"
              rel="noreferrer"
            >
              console.groq.com/keys
            </a>
            . Your browser sends it to Groq only, never to this app’s server.
          </>
        }
      >
        <input
          type="password"
          autoComplete="off"
          className="field max-w-md"
          placeholder="gsk_…"
          value={key}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <label className="flex w-fit cursor-pointer items-center gap-2.5">
        <input
          type="checkbox"
          className="size-4"
          checked={remember}
          onChange={(e) => setRemember(e.target.checked)}
        />
        Remember it in this browser (otherwise it is forgotten when the tab closes)
      </label>
      <button type="submit" className="btn btn-main" disabled={!key.trim()}>
        Use this key
      </button>
    </form>
  )
}

function Connection() {
  const { model, run, setKey, setModel } = useAi()
  return (
    <details>
      <summary className="w-fit font-medium text-quiet">Groq settings</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="Model">
          <input
            key={model}
            className="field w-72!"
            defaultValue={model}
            disabled={run !== null}
            onBlur={(e) => setModel(e.target.value)}
          />
        </Field>
        <button
          type="button"
          className="btn"
          disabled={run !== null}
          onClick={() => setKey('', false)}
        >
          Forget the key
        </button>
      </div>
    </details>
  )
}

function Progress({ mode, onStop }: { mode: Mode; onStop: () => void }) {
  const run = useAi((s) => s.run)!
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])
  const step = `${Math.min(run.done + 1, run.total)} of ${run.total}`
  const left = run.waitUntil ? Math.max(1, Math.ceil((run.waitUntil - now) / 1000)) : 0
  return (
    <div className="space-y-3">
      <div
        role="progressbar"
        aria-label="Requests done"
        aria-valuenow={run.done}
        aria-valuemax={run.total}
        className="h-1.5 overflow-hidden rounded-full bg-line"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width]"
          style={{ width: `${(100 * run.done) / run.total}%` }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {/* The countdown is left out of the announcement, or it would be read every second. */}
        <p role="status" className="flex-1">
          {run.mode === mode ? `Working on request ${step}.` : 'Busy with another draft.'}
          {run.waitUntil && ' Waiting for Groq’s limit.'}
          {run.waitUntil && <span aria-hidden> Continues in {left} s.</span>}
        </p>
        <button type="button" className="btn" onClick={onStop}>
          Stop
        </button>
      </div>
    </div>
  )
}

/** The suggested labels, to correct before messages are written for them. */
function Plan({ locked }: { locked: boolean }) {
  const { brief, work, setWork } = useDraft()
  const [reply] = work.create.replies
  const plan = useMemo(() => readPlan(brief, [reply]), [brief, reply])
  const { name, labels } = plan.replies[0]
  const rows = labels.map((l) => ({ id: nodeId(l.path), note: l.note }))
  const save = (next: typeof rows) => setWork('create', { replies: [planText(name, next)] })
  const change = (i: number, patch: Partial<(typeof rows)[number]>) =>
    save(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)).filter((r) => r.id.trim()))

  return (
    <fieldset disabled={locked} className="space-y-2">
      <legend className="font-medium">Check the labels</legend>
      <p className="text-sm text-quiet">
        A slash puts a label inside another, like orders/cancel. The description tells the AI which
        messages belong there, what doesn’t, and what your bot does with them.
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {rows.map((row, i) => (
          <li key={`${i}:${row.id}`} className="flex flex-wrap items-center gap-2 py-2">
            <input
              aria-label={`Label ${i + 1}`}
              className="field sm:w-56!"
              defaultValue={row.id}
              onBlur={(e) => e.target.value !== row.id && change(i, { id: e.target.value })}
            />
            <textarea
              aria-label={`What belongs under ${row.id}`}
              className="field min-h-16 min-w-48 flex-1"
              rows={3}
              defaultValue={row.note}
              onBlur={(e) =>
                e.target.value !== row.note &&
                change(i, { note: e.target.value.replace(/\s*\n\s*/g, ' ') })
              }
            />
            <button
              type="button"
              className="btn btn-quiet"
              aria-label={`Remove ${row.id}`}
              onClick={() => save(rows.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="btn"
          onClick={() => {
            let n = 1
            while (rows.some((r) => r.id === `new_label_${n}`)) n++
            save([...rows, { id: `new_label_${n}`, note: '' }])
          }}
        >
          Add a label
        </button>
        <button type="button" className="btn" onClick={() => setWork('create', { replies: [''] })}>
          Start again
        </button>
      </div>
      {plan.problems.length > 0 && (
        <ProblemNote
          problem={{ message: 'These labels don’t work yet.', problems: plan.problems }}
        />
      )}
    </fieldset>
  )
}
