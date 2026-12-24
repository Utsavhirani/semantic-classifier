import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { Brief } from '../api/types'
import type { Target } from '../lib/drafting'
import { emptyBrief } from '../lib/tree'

export type Mode = 'create' | Target

interface Work {
  perLabel: number
  /** One entry per pasted reply. A follow-up gets its own. */
  replies: string[]
  /** Chosen label ids. Null follows the suggestion. */
  picked: string[] | null
}

interface State {
  mode: Mode
  /** Describes the bot for a new project. An open project has its own. */
  brief: Brief
  work: Record<Mode, Work>
  setMode: (mode: Mode) => void
  setBrief: (patch: Partial<Brief>) => void
  setWork: (mode: Mode, patch: Partial<Work>) => void
}

const fresh = (perLabel: number): Work => ({ perLabel, replies: [''], picked: null })

/** Kept for this tab only, so going to the AI chat and back never loses anything. */
export const useDraft = create<State>()(
  persist(
    (set) => ({
      mode: 'create',
      brief: emptyBrief(),
      work: { create: fresh(20), examples: fresh(20), test_set: fresh(10) },
      setMode: (mode) => set({ mode }),
      setBrief: (patch) => set((s) => ({ brief: { ...s.brief, ...patch } })),
      setWork: (mode, patch) =>
        set((s) => ({ work: { ...s.work, [mode]: { ...s.work[mode], ...patch } } })),
    }),
    { name: 'semclf-draft', version: 1, storage: createJSONStorage(() => sessionStorage) },
  ),
)
