import { useMemo, useState } from 'react'
import { api } from '../api/client'
import type { Brief, Example, Path, Project } from '../api/types'
import { BuiltIn } from '../components/BuiltIn'
import { Field, ProblemNote, Segmented } from '../components/ui'
import {
  changeMessage,
  checkMore,
  checkNew,
  createPrompt,
  doubts,
  filingPrompt,
  mixUps,
  readFiling,
  separatePrompt,
  targetsFor,
  testPrompt,
  trainingPrompt,
  type Draft,
  type Filed,
  type Mode,
} from '../lib/drafting'
import { countExamples, emptyBrief, leafPaths, nodeId, prettyPath } from '../lib/tree'
import { useAi } from '../store/ai'
import { useDraft } from '../store/draft'
import { toProblem, useStore, type Problem } from '../store/project'
import { useToast } from '../store/toast'

const INTRO: Record<Mode, string> = {
  create:
    'Describe your bot, and an AI can propose the labels and write the first training messages.',
  examples: 'Get more training messages for the labels that need them.',
  test_set:
    'Get messages to test with. The AI is never shown your training messages, because copying them would make the score look better than it is.',
}

export function DraftPage() {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const { mode, way, setMode, setWay, setWork, setBrief } = useDraft()
  const running = useAi((s) => s.run !== null)
  const stop = useAi((s) => s.stop)
  const work = useDraft((s) => s.work[mode])
  const newBrief = useDraft((s) => s.brief)
  const creating = mode === 'create'
  const brief = creating ? newBrief : (project.brief ?? emptyBrief())
  const { perLabel, replies, changes, filed } = work

  const leaves = useMemo(() => leafPaths(project), [project])
  const counts = useMemo(
    () => countExamples(mode === 'test_set' ? project.test_set : project.examples),
    [project, mode],
  )
  const targets = useMemo(
    () => (mode === 'create' ? [] : targetsFor(project, mode, work.picked)),
    [project, mode, work.picked],
  )

  const blocked = !brief.about.trim()
    ? 'Say what the bot does first.'
    : !creating && !targets.length
      ? 'Choose at least one label first.'
      : null
  const prompt = useMemo(() => {
    if (creating) return createPrompt(brief, perLabel)
    const described = { ...project, brief }
    return mode === 'examples'
      ? trainingPrompt(described, targets, perLabel)
      : testPrompt(described, targets, perLabel)
  }, [creating, mode, brief, project, targets, perLabel])

  const draft = useMemo(() => {
    const pasted = replies.filter((r) => r.trim())
    if (!pasted.length) return null
    return creating
      ? checkNew(brief, perLabel, pasted, changes)
      : checkMore(project, mode, targets, perLabel, pasted, changes)
  }, [replies, changes, creating, mode, brief, project, targets, perLabel])

  const changeBrief = (patch: Partial<Brief>) => {
    if (creating) setBrief(patch)
    else
      edit(
        'Describe the bot',
        (p) => ({ ...p, brief: { ...(p.brief ?? emptyBrief()), ...patch } }),
        {
          merge: `brief:${Object.keys(patch).join()}`,
        },
      )
  }
  const apply = ({ project: next, added }: Draft) => {
    stop()
    setWork(mode, { replies: [''], picked: null, changes: {}, filed: {} })
    if (creating) {
      const [name] = useStore.getState().add([next!])
      useToast.getState().show(`Created ${name} with ${added.length} messages`)
      setMode('test_set')
      window.scrollTo(0, 0)
    } else
      edit(
        `Add ${added.length} AI-written messages`,
        (p) => ({ ...p, [mode]: [...p[mode], ...added] }),
        { toast: `Added ${added.length} ${mode === 'examples' ? 'training' : 'test'} messages` },
      )
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="space-y-3">
        <h1 className="headline">Draft with AI</h1>
        <div className="max-w-xl">
          <Segmented
            label="What to draft"
            options={[
              { id: 'create', name: 'New classifier' },
              { id: 'examples', name: 'Training' },
              { id: 'test_set', name: 'Test' },
            ]}
            value={mode}
            onChange={setMode}
          />
        </div>
        <p className="max-w-[70ch] text-quiet">{INTRO[mode]}</p>
      </div>

      <section className="sheet space-y-4">
        <h2 className="title">1. Describe the bot</h2>
        <Field label="What does it do?">
          <textarea
            className="field"
            rows={3}
            placeholder="Answers customers of an online shoe store: orders, returns, sizes, payments"
            value={brief.about}
            onChange={(e) => changeBrief({ about: e.target.value })}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Who writes to it? (optional)">
            <input
              className="field"
              placeholder="Shoppers, mostly on their phones"
              value={brief.audience}
              onChange={(e) => changeBrief({ audience: e.target.value })}
            />
          </Field>
          <Field
            label="Languages"
            hint="The embedding model only knows English. Messages in other languages will mostly go to the LLM."
          >
            <input
              className="field"
              placeholder="English"
              value={brief.languages}
              onChange={(e) => changeBrief({ languages: e.target.value })}
            />
          </Field>
        </div>
        <details>
          <summary className="w-fit font-medium text-quiet">Add real messages (optional)</summary>
          <div className="mt-3">
            <Field
              label="Real messages, one per line"
              hint="The first 40 are included in the prompts for labels and training, so the AI you choose will see them. Remove names, numbers and other personal details first."
            >
              <textarea
                className="field"
                rows={5}
                value={brief.samples}
                onChange={(e) => changeBrief({ samples: e.target.value })}
              />
            </Field>
          </div>
        </details>
        {!creating && (
          <Labels
            leaves={leaves}
            targets={targets}
            counts={counts}
            notes={brief.notes}
            onPick={(picked) => setWork(mode, { picked })}
            onNote={(id, note) => changeBrief({ notes: { ...brief.notes, [id]: note } })}
          />
        )}
        <Field label="Messages per label">
          <select
            className="field max-w-32"
            value={perLabel}
            onChange={(e) => setWork(mode, { perLabel: Number(e.target.value) })}
          >
            {[5, 10, 20, 30, 40].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </Field>
      </section>

      <section className="sheet space-y-4">
        <h2 className="title">2. Let the AI write</h2>
        <div className="max-w-md">
          <Segmented
            label="Which AI to use"
            options={[
              { id: 'chat', name: 'My own AI chat' },
              { id: 'builtin', name: 'Groq, in this app' },
            ]}
            value={way}
            onChange={setWay}
          />
        </div>
        {way === 'builtin' ? (
          <BuiltIn mode={mode} blocked={blocked} />
        ) : (
          <>
            <CopyPrompt key={mode} text={prompt} disabled={!!blocked} />
            {blocked && <p className="text-quiet">{blocked}</p>}
            {creating && !blocked && (
              <p className="text-sm text-quiet">
                The AI asks a few questions, then shows you the labels, and writes the messages once
                you agree. Paste only its last answer below.
              </p>
            )}
            {mode === 'test_set' && (
              <p className="text-sm text-quiet">
                Start a new chat for this one, so the AI doesn’t remember the training messages.
              </p>
            )}
          </>
        )}
        {mode === 'examples' && project.examples.length > 0 && (
          <p className="text-sm text-quiet">
            The prompt includes a few of your training messages, so the AI writes different ones.
          </p>
        )}
      </section>

      {(way === 'chat' || draft?.project) && (
        <section className="sheet space-y-3">
          <h2 className="title">{way === 'chat' ? '3. Paste the reply' : '3. Review'}</h2>
          {way === 'chat' &&
            replies.map((reply, i) => (
              <textarea
                key={i}
                aria-label={i ? `Follow-up reply ${i}` : 'Reply from the AI'}
                className="field font-mono text-sm"
                rows={i ? 5 : 8}
                placeholder={i ? 'Paste the follow-up reply here' : 'Paste the whole reply here'}
                value={reply}
                onChange={(e) =>
                  setWork(mode, { replies: replies.map((r, j) => (j === i ? e.target.value : r)) })
                }
              />
            ))}
          {draft && (
            <Review
              draft={draft}
              creating={creating}
              writing={mode !== 'test_set'}
              current={project}
              busy={running}
              filed={filed}
              builtIn={way === 'builtin'}
              onSeparate={(pair) => void useAi.getState().separate(mode, pair)}
              onFiled={(next) => setWork(mode, { filed: { ...filed, ...next } })}
              onMove={(from, text, to) =>
                setWork(mode, {
                  changes: changeMessage(changes, from, text, null),
                  replies: [...replies.filter((r) => r.trim()), `[${nodeId(to)}]\n${text}\n[end]`],
                })
              }
              onFollowUp={
                way === 'chat'
                  ? () => {
                      // New messages are added to the first reply. A broken answer is replaced by hand.
                      if (draft.project && replies[replies.length - 1].trim())
                        setWork(mode, { replies: [...replies, ''] })
                    }
                  : null
              }
              onChange={(path, shown, next) =>
                setWork(mode, { changes: changeMessage(changes, path, shown, next) })
              }
              onApply={() => apply(draft)}
              onClear={() => {
                stop()
                setWork(mode, { replies: [''], changes: {}, filed: {} })
              }}
            />
          )}
        </section>
      )}
    </div>
  )
}

function Labels({
  leaves,
  targets,
  counts,
  notes,
  onPick,
  onNote,
}: {
  leaves: Path[]
  targets: Path[]
  counts: Map<string, number>
  notes: Record<string, string>
  onPick: (ids: string[]) => void
  onNote: (id: string, note: string) => void
}) {
  const chosen = targets.map(nodeId)
  return (
    <fieldset>
      <legend className="mb-1.5 font-medium">Labels to write for</legend>
      <p className="mb-2 text-sm text-quiet">
        A few words on what belongs under each label help the AI file messages correctly.
      </p>
      <ul className="divide-y divide-line">
        {leaves.map((leaf) => {
          const id = nodeId(leaf)
          return (
            <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
              <label className="flex min-h-10 min-w-60 flex-1 cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={chosen.includes(id)}
                  onChange={(e) =>
                    onPick(e.target.checked ? [...chosen, id] : chosen.filter((c) => c !== id))
                  }
                />
                <span className="flex-1">{prettyPath(leaf)}</span>
                <span className="text-quiet tabular-nums">{counts.get(id) ?? 0}</span>
              </label>
              <input
                aria-label={`What belongs under ${prettyPath(leaf)}`}
                className="field sm:w-80!"
                placeholder="What belongs here"
                value={notes[id] ?? ''}
                onChange={(e) => onNote(id, e.target.value)}
              />
            </li>
          )
        })}
      </ul>
      <div className="mt-2 flex gap-3">
        <button type="button" className="btn" onClick={() => onPick(leaves.map(nodeId))}>
          Choose all
        </button>
        <button type="button" className="btn" onClick={() => onPick([])}>
          Choose none
        </button>
      </div>
    </fieldset>
  )
}

function CopyPrompt({
  text,
  disabled,
  name = 'Copy prompt',
  onCopy,
}: {
  text: string
  disabled?: boolean
  name?: string
  onCopy?: () => void
}) {
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
      setFailed(false)
    } catch {
      // Browsers only allow this on localhost and https.
      setFailed(true)
    }
    onCopy?.()
  }
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn btn-main"
        disabled={disabled}
        onClick={() => void copy()}
      >
        {copied === text ? 'Copied' : name}
      </button>
      {failed && (
        <p role="alert">This browser didn’t allow copying. Select the text below and copy it.</p>
      )}
      {!disabled && (
        <details open={failed || undefined}>
          <summary className="w-fit font-medium text-quiet">Show the prompt</summary>
          <textarea
            readOnly
            aria-label="Prompt text"
            className="field mt-2 font-mono text-sm"
            rows={12}
            value={text}
            onFocus={(e) => e.target.select()}
          />
        </details>
      )}
    </div>
  )
}

function Review({
  draft,
  creating,
  writing,
  current,
  busy,
  filed,
  builtIn,
  onSeparate,
  onFiled,
  onMove,
  onFollowUp,
  onChange,
  onApply,
  onClear,
}: {
  draft: Draft
  creating: boolean
  /** Training messages, which can be tried out before they are added. */
  writing: boolean
  current: Project
  busy: boolean
  filed: Filed
  builtIn: boolean
  onSeparate: (pair: [Path, Path]) => void
  onFiled: (filed: Filed) => void
  onMove: (from: Path, text: string, to: Path) => void
  /** Null when the app writes the missing messages itself. */
  onFollowUp: (() => void) | null
  onChange: (path: Path, shown: string, next: string | null) => void
  onApply: () => void
  onClear: () => void
}) {
  const { project, added, problems, notes, followUp } = draft
  const unsure = doubts(added, filed)
  const leafOf = (id: string) => project && leafPaths(project).find((l) => nodeId(l) === id)
  const byLeaf = new Map<string, string[]>()
  for (const e of added) byLeaf.set(nodeId(e.path), [...(byLeaf.get(nodeId(e.path)) ?? []), e.text])
  const shown = project
    ? leafPaths(project).filter((leaf) => creating || byLeaf.has(nodeId(leaf)))
    : []
  return (
    <div className="space-y-4">
      {followUp && !busy && (
        <ProblemNote
          problem={{
            message: project
              ? 'Some labels are short of messages.'
              : 'This reply can’t be used yet.',
            problems,
          }}
          action={
            onFollowUp && (
              <div className="space-y-2">
                <p>
                  {project
                    ? 'Send this to the same chat and paste its answer in the new box. You can also carry on without it.'
                    : 'Send this to the same chat, then paste the new answer in place of the old one.'}
                </p>
                <CopyPrompt text={followUp} name="Copy follow-up prompt" onCopy={onFollowUp} />
              </div>
            )
          }
        />
      )}
      {notes.length > 0 && (
        <ul className="list-disc pl-5 text-quiet">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {project && (
        <>
          <h3 className="font-semibold" role="status">
            {creating
              ? `${project.name}: ${shown.length} labels, ${added.length} messages`
              : `${added.length} new messages`}
          </h3>
          {unsure.length > 0 && (
            <section className="space-y-2">
              <h4 className="font-medium">
                Check {unsure.length} {unsure.length === 1 ? 'message' : 'messages'}
              </h4>
              <p className="text-sm text-quiet">
                Asked again without seeing the label, the AI filed these somewhere else.
              </p>
              <ul className="divide-y divide-line border-y border-line">
                {unsure.map((e) => {
                  const other = leafOf(filed[e.text])
                  return (
                    <li key={nodeId(e.path) + e.text} className="space-y-2 py-3">
                      <p className="font-medium">{e.text}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => onFiled({ [e.text]: nodeId(e.path) })}
                        >
                          Keep in {prettyPath(e.path)}
                        </button>
                        {other && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => onMove(e.path, e.text, other)}
                          >
                            Move to {prettyPath(other)}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-quiet"
                          onClick={() => onChange(e.path, e.text, null)}
                        >
                          {other ? 'Delete' : 'Delete (unclear)'}
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          <ul className="divide-y divide-line border-y border-line">
            {shown.map((leaf) => {
              const id = nodeId(leaf)
              const texts = byLeaf.get(id) ?? []
              const note = creating && project.brief?.notes[id]
              return (
                <li key={id}>
                  <details>
                    <summary className="py-2">
                      <span className="font-medium">{prettyPath(leaf)}</span>
                      <span className="ml-2 text-quiet tabular-nums">{texts.length}</span>
                      {note && <span className="block pl-4 text-sm text-quiet">{note}</span>}
                    </summary>
                    <ul className="space-y-1 pb-3 pl-4">
                      {texts.map((t) => (
                        <li key={t} className="flex items-center gap-2">
                          <input
                            aria-label={`Message in ${prettyPath(leaf)}`}
                            className="field border-transparent! hover:border-edge!"
                            defaultValue={t}
                            onBlur={(e) =>
                              e.target.value.trim() !== t && onChange(leaf, t, e.target.value)
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-quiet"
                            aria-label={`Delete “${t}”`}
                            onClick={() => onChange(leaf, t, null)}
                          >
                            Delete
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              )
            })}
          </ul>
          {!builtIn && !busy && added.length > 0 && (
            <SecondLook
              key={added.length}
              project={project}
              added={added}
              filed={filed}
              onFiled={onFiled}
            />
          )}
          {writing && !busy && (
            <MixUps
              project={project}
              builtIn={builtIn}
              onSeparate={onSeparate}
              onCopied={onFollowUp ?? undefined}
            />
          )}
          {creating && (
            <p className="text-quiet">
              This adds a new project. “{current.name || 'Untitled project'}” stays as it is.
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-3">
        {project && (
          <button
            type="button"
            className="btn btn-main"
            disabled={!added.length || busy}
            onClick={onApply}
          >
            {creating ? 'Create this classifier' : `Add ${added.length} messages`}
          </button>
        )}
        <button type="button" className="btn" onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  )
}

/** The blind check for people using their own AI chat. */
function SecondLook({
  project,
  added,
  filed,
  onFiled,
}: {
  project: Project
  added: Example[]
  filed: Filed
  onFiled: (filed: Filed) => void
}) {
  const [reply, setReply] = useState('')
  const texts = useMemo(() => added.map((e) => e.text).sort((a, b) => a.localeCompare(b)), [added])
  const described = { ...project, brief: project.brief ?? emptyBrief() }
  const found = readFiling(described, texts, reply)
  const count = Object.keys(found).length
  return (
    <details>
      <summary className="w-fit font-medium text-quiet">
        Double-check the labels {Object.keys(filed).length > 0 && '(done)'}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-sm text-quiet">
          Send this in a new chat. The AI files every message again without seeing its label, and
          you review where it disagrees.
        </p>
        <CopyPrompt text={filingPrompt(described, texts)} name="Copy checking prompt" />
        <textarea
          aria-label="Reply to the checking prompt"
          className="field font-mono text-sm"
          rows={4}
          placeholder="Paste the reply here"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          disabled={!count}
          onClick={() => {
            onFiled(found)
            setReply('')
          }}
        >
          Compare {count} of {texts.length} messages
        </button>
      </div>
    </details>
  )
}

/** Tries the draft out on part of its own messages, to find labels that need work. */
function MixUps({
  project,
  builtIn,
  onSeparate,
  onCopied,
}: {
  project: Project
  builtIn: boolean
  onSeparate: (pair: [Path, Path]) => void
  onCopied?: () => void
}) {
  const [state, setState] = useState<{
    project: Project
    tested: number
    right: number
    pairs: ReturnType<typeof mixUps>
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Problem | null>(null)
  const result = state?.project === project ? state : null
  const described = { ...project, brief: project.brief ?? emptyBrief() }
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      // Without the test set, the server holds out a fifth of the training messages.
      const { report } = await api.evaluate({ ...project, test_set: [] }, 0)
      const pairs = mixUps(report.items)
      const wrong = pairs.reduce((n, p) => n + p.count, 0)
      setState({ project, tested: report.n, right: report.n - wrong, pairs })
    } catch (e) {
      setError(toProblem(e))
    } finally {
      setBusy(false)
    }
  }
  if (error) return <ProblemNote problem={error} onRetry={() => void run()} />
  if (!result)
    return (
      <div className="space-y-2">
        <button type="button" className="btn" disabled={busy} onClick={() => void run()}>
          {busy ? 'Checking…' : 'Find labels that get mixed up'}
        </button>
        <p className="text-sm text-quiet">
          Trains on most of the training messages and tries the rest. Uses no AI requests.
        </p>
      </div>
    )
  return (
    <section className="space-y-2">
      <h4 className="font-medium" role="status">
        Best guess right for {result.right} of {result.tested} held-out messages
      </h4>
      {result.pairs.length === 0 ? (
        <p className="text-quiet">No labels were mixed up.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {result.pairs.slice(0, 5).map(({ pair, count }) => (
            <li
              key={pair.map(nodeId).join('\n')}
              className="flex flex-wrap items-center justify-between gap-3 py-2"
            >
              <span>
                {prettyPath(pair[0])} and {prettyPath(pair[1])}
                <span className="ml-2 text-quiet tabular-nums">
                  {count} {count === 1 ? 'mix-up' : 'mix-ups'}
                </span>
              </span>
              {builtIn ? (
                <button type="button" className="btn" onClick={() => onSeparate(pair)}>
                  Write messages that tell them apart
                </button>
              ) : (
                <CopyPrompt
                  text={separatePrompt(described, pair, 10)}
                  name="Copy prompt to tell them apart"
                  onCopy={onCopied}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-quiet">
        If two labels keep getting mixed up, consider making them one.
      </p>
    </section>
  )
}
