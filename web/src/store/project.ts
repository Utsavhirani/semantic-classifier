import { get as idbGet, set as idbSet } from 'idb-keyval'
import { create } from 'zustand'
import { api, ApiError } from '../api/client'
import type { Project } from '../api/types'
import { blankProject, emptyLeaves, parseProject, prettyPath, trainingKey } from '../lib/tree'

const DB_KEY = 'semclf-project'
const MAX_UNDO = 50

export interface Problem {
  message: string
  problems: string[]
}

export const toProblem = (e: unknown): Problem => ({
  message: e instanceof Error ? e.message : String(e),
  problems: e instanceof ApiError ? e.problems : [],
})

interface State {
  project: Project | null
  loadError: Problem | null
  saveFailed: boolean
  history: { project: Project; label: string }[]
  /** trainingKey of the project the server last trained. */
  trainedKey: string | null
  trainMs: number | null
  training: boolean
  trainError: Problem | null
  load: () => Promise<void>
  /** Apply a change. Repeated changes with the same `merge` key undo as one. */
  edit: (label: string, fn: (p: Project) => Project, merge?: string) => void
  undo: () => void
  loadSample: () => Promise<void>
  startBlank: () => void
  train: () => Promise<boolean>
  markTrained: (project: Project) => void
}

let lastMerge: string | null = null

export const useStore = create<State>()((set, get) => ({
  project: null,
  loadError: null,
  saveFailed: false,
  history: [],
  trainedKey: null,
  trainMs: null,
  training: false,
  trainError: null,

  load: async () => {
    set({ loadError: null })
    try {
      const saved = await idbGet<unknown>(DB_KEY).catch(() => undefined)
      const project = saved ? parseProject(JSON.stringify(saved)) : await api.sampleProject()
      if (!get().project) set({ project })
    } catch (e) {
      set({ loadError: toProblem(e) })
    }
  },

  edit: (label, fn, merge) => {
    const { project, history } = get()
    if (!project) return
    const next = fn(project)
    if (next === project) return
    const merged = merge !== undefined && merge === lastMerge
    lastMerge = merge ?? null
    set({
      project: next,
      history: merged ? history : [...history, { project, label }].slice(-MAX_UNDO),
      trainError: null,
    })
  },

  undo: () => {
    const { history } = get()
    const last = history[history.length - 1]
    if (!last) return
    lastMerge = null
    set({ project: last.project, history: history.slice(0, -1), trainError: null })
  },

  loadSample: async () => {
    const sample = await api.sampleProject()
    if (get().project) get().edit('Load the sample project', () => sample)
    else set({ project: sample, loadError: null })
  },

  startBlank: () => {
    if (get().project) get().edit('Start a blank project', blankProject)
    else set({ project: blankProject(), loadError: null })
  },

  train: async () => {
    const { project, training } = get()
    if (!project || training) return false
    const empty = emptyLeaves(project)
    if (empty.length) {
      set({
        trainError: {
          message: 'Every label needs at least one training message. Still empty:',
          problems: empty.map(prettyPath),
        },
      })
      return false
    }
    set({ training: true, trainError: null })
    try {
      const res = await api.train(project)
      set({ trainedKey: trainingKey(project), trainMs: res.train_ms })
      return true
    } catch (e) {
      set({ trainError: toProblem(e) })
      return false
    } finally {
      set({ training: false })
    }
  },

  markTrained: (project) => set({ trainedKey: trainingKey(project) }),
}))

// The browser owns the project: save it shortly after every change.
let timer: ReturnType<typeof setTimeout> | undefined
const save = () => {
  clearTimeout(timer)
  timer = undefined
  const { project } = useStore.getState()
  idbSet(DB_KEY, project).then(
    () => useStore.setState({ saveFailed: false }),
    () => useStore.setState({ saveFailed: true }),
  )
}
useStore.subscribe((state, prev) => {
  if (!state.project || state.project === prev.project) return
  clearTimeout(timer)
  timer = setTimeout(save, 250)
})
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => timer !== undefined && save())
}
