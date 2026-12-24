import { get as idbGet, update as idbUpdate } from 'idb-keyval'
import { create } from 'zustand'
import type { Run } from '../lib/runs'
import { runsKey } from './project'

interface State {
  /** Runs of the open project. */
  runs: Run[]
  projectId: string | null
  loaded: boolean
  saveFailed: boolean
  open: (projectId: string | null) => Promise<void>
  /** Takes the project, because another one may be open by the time a run is finished. */
  add: (run: Run, projectId: string) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  /** Put back a deleted run where it was. */
  restore: (run: Run) => void
}

const channel =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('semclf-runs')
    : null

const newestFirst = (runs: Run[]) => [...runs].sort((a, b) => b.at - a.at)

export const useRuns = create<State>()((set, get) => {
  const read = async (projectId: string) => {
    const runs = await idbGet<Run[]>(runsKey(projectId)).catch(() => undefined)
    if (get().projectId === projectId) set({ runs: runs ?? [], loaded: true })
  }
  /** Changes what is stored now, so runs saved by another tab are never lost. */
  const change = (projectId: string | null, fn: (runs: Run[]) => Run[]) => {
    if (!projectId) return
    const shown = get().projectId === projectId && get().loaded
    if (shown) set({ runs: fn(get().runs) })
    idbUpdate<Run[]>(runsKey(projectId), (old) => fn(old ?? [])).then(
      () => {
        set({ saveFailed: false })
        channel?.postMessage(projectId)
        // It was still loading, and may have read the runs from before this change.
        if (!shown) void read(projectId)
      },
      () => set({ saveFailed: true }),
    )
  }
  channel?.addEventListener('message', (e: MessageEvent<string>) => {
    if (e.data === get().projectId) void read(e.data)
  })
  return {
    runs: [],
    projectId: null,
    loaded: false,
    saveFailed: false,
    open: async (projectId) => {
      set({ projectId, runs: [], loaded: false })
      if (projectId) await read(projectId)
    },
    add: (run, projectId) => change(projectId, (runs) => [run, ...runs]),
    rename: (id, name) =>
      change(get().projectId, (runs) => runs.map((r) => (r.id === id ? { ...r, name } : r))),
    remove: (id) => change(get().projectId, (runs) => runs.filter((r) => r.id !== id)),
    restore: (run) =>
      change(get().projectId, (runs) => newestFirst([...runs.filter((r) => r.id !== run.id), run])),
  }
})
