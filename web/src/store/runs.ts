import { get as idbGet, set as idbSet } from 'idb-keyval'
import { create } from 'zustand'
import type { Run } from '../lib/runs'

const DB_KEY = 'semclf-runs'

interface State {
  runs: Run[]
  loaded: boolean
  saveFailed: boolean
  load: () => Promise<void>
  add: (run: Run) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
}

export const useRuns = create<State>()((set, get) => {
  const update = (runs: Run[]) => {
    set({ runs })
    idbSet(DB_KEY, runs).then(
      () => set({ saveFailed: false }),
      () => set({ saveFailed: true }),
    )
  }
  return {
    runs: [],
    loaded: false,
    saveFailed: false,
    load: async () => {
      if (get().loaded) return
      const saved = await idbGet<Run[]>(DB_KEY).catch(() => undefined)
      if (!get().loaded) set({ runs: saved ?? [], loaded: true })
    },
    add: (run) => update([run, ...get().runs]),
    rename: (id, name) => update(get().runs.map((r) => (r.id === id ? { ...r, name } : r))),
    remove: (id) => update(get().runs.filter((r) => r.id !== id)),
  }
})
