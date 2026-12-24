import { create } from 'zustand'
import type { Path, Prediction } from '../api/types'

const MAX_RECENT = 5

export interface Sent {
  id: number
  text: string
  /** Known answer, when the message came from the test set. */
  expected: Path | null
}

export interface Recent extends Sent {
  escalated: boolean
  path: Path
}

interface State {
  /** What is in the box, kept while visiting other pages. */
  text: string
  sent: Sent | null
  result: { id: number; prediction: Prediction } | null
  recent: Recent[]
  setText: (text: string) => void
  send: (text: string, expected: Path | null) => void
  finish: (sent: Sent, prediction: Prediction) => void
  clearResult: () => void
  /** For another project, whose labels these messages don't belong to. */
  reset: () => void
}

let nextId = 1

export const usePlayground = create<State>()((set) => ({
  text: '',
  sent: null,
  result: null,
  recent: [],
  setText: (text) => set({ text }),
  send: (raw, expected) => {
    const text = raw.trim()
    if (text) set({ text, sent: { id: nextId++, text, expected } })
  },
  finish: (sent, prediction) =>
    set((s) => {
      const entry = { ...sent, escalated: prediction.escalated, path: prediction.path }
      const known = s.recent.some((r) => r.text === sent.text)
      return {
        result: { id: sent.id, prediction },
        recent: known
          ? s.recent.map((r) => (r.text === sent.text ? entry : r))
          : [entry, ...s.recent].slice(0, MAX_RECENT + 1),
      }
    }),
  clearResult: () => set({ result: null }),
  reset: () => set({ text: '', sent: null, result: null, recent: [] }),
}))
