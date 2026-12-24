import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Brief } from '../api/types'
import type { Changes, Filed, Mode } from '../lib/drafting'
import { emptyBrief } from '../lib/tree'

/** Run the prompts in the user's own AI chat, or from the app with their API key. */
export type Way = 'chat' | 'builtin'

interface Work {
  perLabel: number
  /** One entry per pasted reply. A follow-up gets its own. */
  replies: string[]
  /** Chosen label ids. Null follows the suggestion. */
  picked: string[] | null
  /** Edits to the drafted messages. */
  changes: Changes
  /** Where a second look put the messages. */
  filed: Filed
}

interface State {
  mode: Mode
  way: Way
  /** Describes the bot for a new project. An open project has its own. */
  brief: Brief
  work: Record<Mode, Work>
  /** The project that `work.examples` and `work.test_set` are for. */
  owner: string | null
  /** The same for projects that aren't open. */
  others: Record<string, Pick<Record<Mode, Work>, 'examples' | 'test_set'>>
  openProject: (id: string | null) => void
  setMode: (mode: Mode) => void
  setWay: (way: Way) => void
  setBrief: (patch: Partial<Brief>) => void
  setWork: (mode: Mode, patch: Partial<Work>) => void
}

const fresh = (perLabel: number): Work => ({
  perLabel,
  replies: [''],
  picked: null,
  changes: {},
  filed: {},
})

/** Kept for this tab only, so going to the AI chat and back never loses anything. */
export const useDraft = create<State>()(
  persist(
    (set) => ({
      mode: 'create',
      way: 'chat',
      brief: emptyBrief(),
      work: { create: fresh(20), examples: fresh(20), test_set: fresh(10) },
      owner: null,
      others: {},
      openProject: (id) =>
        set(({ owner, others, work }) => {
          if (id === null || id === owner) return {}
          // Drafts from before there could be several projects belong to the first one opened.
          if (owner === null) return { owner: id }
          const { [id]: mine, ...rest } = others
          return {
            owner: id,
            others: { ...rest, [owner]: { examples: work.examples, test_set: work.test_set } },
            work: { ...work, ...(mine ?? { examples: fresh(20), test_set: fresh(10) }) },
          }
        }),
      setMode: (mode) => set({ mode }),
      setWay: (way) => set({ way }),
      setBrief: (patch) => set((s) => ({ brief: { ...s.brief, ...patch } })),
      setWork: (mode, patch) =>
        set((s) => ({ work: { ...s.work, [mode]: { ...s.work[mode], ...patch } } })),
    }),
    { name: 'semclf-draft', version: 3, storage: createJSONStorage(() => sessionStorage) },
  ),
)
