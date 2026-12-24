import { create } from 'zustand'
import {
  batches,
  checkMore,
  checkNew,
  labelsPrompt,
  planText,
  readPlan,
  readReply,
  targetsFor,
  testPrompt,
  trainingPrompt,
  unnest,
  type Draft,
  type Mode,
} from '../lib/drafting'
import { ask, DEFAULT_MODEL } from '../lib/groq'
import { emptyBrief, leafPaths, nodeId } from '../lib/tree'
import { useDraft } from './draft'
import { useStore } from './project'

export interface Run {
  mode: Mode
  done: number
  total: number
  /** When the next try starts, while waiting for the rate limit. */
  waitUntil: number | null
}

interface State {
  key: string
  /** Keep the key after the tab closes. */
  remember: boolean
  model: string
  run: Run | null
  error: { mode: Mode; message: string } | null
  setKey: (key: string, remember: boolean) => void
  setModel: (model: string) => void
  suggestLabels: () => Promise<void>
  /** Writes messages for every label still short of them. */
  writeMessages: (mode: Mode) => Promise<void>
  stop: () => void
}

const KEY = 'semclf-groq-key'
const MODEL = 'semclf-groq-model'

// Storage can be blocked, and is missing in tests. The key then lasts until a reload.
const attempt = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn()
  } catch {
    return fallback
  }
}
const remembered = attempt(() => localStorage.getItem(KEY), null)

/** What the replies so far amount to. */
function currentDraft(mode: Mode): Draft {
  const { work, brief } = useDraft.getState()
  const { replies, perLabel, picked, changes } = work[mode]
  const texts = replies.filter((r) => r.trim())
  if (mode === 'create') return checkNew(brief, perLabel, texts, changes)
  const project = useStore.getState().project!
  const targets = targetsFor(project, mode, picked)
  return checkMore(project, mode, targets, perLabel, texts, changes)
}

/** The labels still short of messages, grouped into requests. */
export function pending(mode: Mode) {
  const { work, brief } = useDraft.getState()
  const { replies, perLabel } = work[mode]
  const draft = currentDraft(mode)
  if (draft.project || mode !== 'create') return batches(draft.missing)
  const plan = readPlan(brief, replies).project
  return batches(plan ? leafPaths(plan).map((path) => ({ path, more: perLabel })) : [])
}

let abort: AbortController | null = null

export const useAi = create<State>()((set, get) => {
  /** Runs one job at a time, turning failures into something to show. */
  const start = async (
    mode: Mode,
    total: number,
    job: (
      send: (prompt: string, maxTokens: number) => Promise<string>,
      addSteps: (n: number) => void,
    ) => Promise<void>,
  ) => {
    if (get().run || !total) return
    const controller = new AbortController()
    abort = controller
    const update = (patch: Partial<Run>) =>
      set((s) => (abort === controller && s.run ? { run: { ...s.run, ...patch } } : s))
    set({ run: { mode, done: 0, total, waitUntil: null }, error: null })
    try {
      await job(
        async (prompt, maxTokens) => {
          const { key, model } = get()
          const text = await ask(prompt, {
            key,
            model,
            maxTokens,
            signal: controller.signal,
            onWait: (waitUntil) => update({ waitUntil }),
          })
          controller.signal.throwIfAborted()
          update({ done: get().run!.done + 1 })
          return text
        },
        (n) => update({ total: get().run!.total + n }),
      )
    } catch (e) {
      if (!controller.signal.aborted)
        set({ error: { mode, message: e instanceof Error ? e.message : String(e) } })
    } finally {
      if (abort === controller) {
        abort = null
        set({ run: null })
      }
    }
  }

  return {
    key: remembered ?? attempt(() => sessionStorage.getItem(KEY), null) ?? '',
    remember: remembered !== null,
    model: attempt(() => localStorage.getItem(MODEL), null) || DEFAULT_MODEL,
    run: null,
    error: null,

    setKey: (raw, remember) => {
      const key = raw.trim()
      attempt(() => {
        localStorage.removeItem(KEY)
        sessionStorage.removeItem(KEY)
        if (key) (remember ? localStorage : sessionStorage).setItem(KEY, key)
      }, undefined)
      set({ key, remember, error: null })
    },
    setModel: (raw) => {
      const model = raw.trim() || DEFAULT_MODEL
      attempt(() => localStorage.setItem(MODEL, model), undefined)
      set({ model, error: null })
    },

    suggestLabels: () =>
      start('create', 1, async (send) => {
        const { name, labels } = readReply(
          await send(labelsPrompt(useDraft.getState().brief), 1500),
        )
        if (!labels.length)
          throw new Error(
            'The AI’s answer had no labels in it. Try again, or describe the bot in more detail.',
          )
        const paths = unnest(labels.map((l) => l.path))
        const reply = planText(
          name,
          labels.map((l, i) => ({ id: nodeId(paths[i]), note: l.note })),
        )
        useDraft.getState().setWork('create', { replies: [reply], changes: {} })
      }),

    writeMessages: (mode) => {
      const jobs = pending(mode)
      const first = jobs.length
      return start(mode, first, async (send, addSteps) => {
        for (let i = 0; i < jobs.length; i++) {
          const job = jobs[i]
          const { brief, work } = useDraft.getState()
          const { replies } = work[mode]
          const open = useStore.getState().project!
          // Includes what was just drafted, so the AI is told not to repeat it.
          const project = currentDraft(mode).project ?? readPlan(brief, replies).project ?? open
          const described = { ...project, brief: project.brief ?? emptyBrief() }
          const paths = job.map((l) => l.path)
          const count = Math.max(...job.map((l) => l.more))
          const reply = await send(
            mode === 'test_set'
              ? testPrompt(described, paths, count)
              : trainingPrompt(described, paths, count),
            // Messages take about 15 tokens each, and long ones two or three times that.
            300 + 35 * count * paths.length,
          )
          // Saved after each request, so stopping or failing keeps what is done.
          const now = useDraft.getState().work[mode].replies.filter((r) => r.trim())
          useDraft.getState().setWork(mode, { replies: [...now, reply] })
          // Small models sometimes skip a label or repeat themselves, so top up once.
          if (i === first - 1) {
            const extra = pending(mode)
            jobs.push(...extra)
            addSteps(extra.length)
          }
        }
      })
    },

    stop: () => {
      abort?.abort()
      abort = null
      set({ run: null })
    },
  }
})
