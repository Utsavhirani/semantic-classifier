import { get as idbGet, set as idbSet } from 'idb-keyval'
import { create } from 'zustand'
import { api, ApiError } from '../api/client'
import type { Project } from '../api/types'
import { blankProject, parseProject, trainingKey } from '../lib/tree'
import { useToast } from './toast'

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
  load: () => Promise<void>
  /**
   * Apply a change. Repeated changes with the same `merge` key undo as one. `toast` says
   * what happened, with a way to take it back.
   */
  edit: (
    label: string,
    fn: (p: Project) => Project,
    options?: { merge?: string; toast?: string },
  ) => void
  /** Returns the label of the change that was undone. */
  undo: () => string | null
  loadSample: () => Promise<void>
  startBlank: () => void
  markTrained: (project: Project) => void
}

let lastMerge: string | null = null
/** The version this tab last read or wrote. Anything else still needs saving. */
let stored: Project | null = null

export const useStore = create<State>()((set, get) => ({
  project: null,
  loadError: null,
  saveFailed: false,
  history: [],
  trainedKey: null,

  load: async () => {
    set({ loadError: null })
    try {
      const saved = await idbGet<unknown>(DB_KEY).catch(() => undefined)
      const project = saved ? parseProject(JSON.stringify(saved)) : await api.sampleProject()
      if (get().project) return
      // Loading isn't a change. Saving here could overwrite a newer edit from another tab.
      stored = project
      set({ project })
    } catch (e) {
      set({ loadError: toProblem(e) })
    }
  },

  edit: (label, fn, { merge, toast } = {}) => {
    const { project, history } = get()
    if (!project) return
    const next = fn(project)
    if (next === project) return
    const merged = merge !== undefined && merge === lastMerge
    lastMerge = merge ?? null
    set({
      project: next,
      history: merged ? history : [...history, { project, label }].slice(-MAX_UNDO),
    })
    // A toast's Undo reverts the latest change, so it must not outlive the change it names.
    if (toast)
      useToast.getState().show(toast, () => {
        get().undo()
        useToast.getState().dismiss()
      })
    else useToast.getState().dismiss()
  },

  undo: () => {
    const { history } = get()
    const last = history[history.length - 1]
    if (!last) return null
    lastMerge = null
    set({ project: last.project, history: history.slice(0, -1) })
    return last.label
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

  markTrained: (project) => set({ trainedKey: trainingKey(project) }),
}))

// The browser owns the project: save every change, and keep other open tabs on the same
// version so they don't overwrite each other. The first change is saved at once, and the
// ones that follow quickly (dragging a slider) are saved together.
const SAVE_EVERY = 250
const channel =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel(DB_KEY)
    : null
let timer: ReturnType<typeof setTimeout> | undefined

const unsaved = () => useStore.getState().project !== stored

const save = () => {
  const { project } = useStore.getState()
  stored = project
  clearTimeout(timer)
  timer = setTimeout(() => {
    timer = undefined
    if (unsaved()) save()
  }, SAVE_EVERY)
  idbSet(DB_KEY, project).then(
    () => {
      channel?.postMessage('saved')
      if (useStore.getState().saveFailed) useStore.setState({ saveFailed: false })
    },
    () => useStore.setState({ saveFailed: true }),
  )
}

useStore.subscribe(({ project }) => {
  if (project && unsaved() && timer === undefined) save()
})

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => unsaved() && save())
}

channel?.addEventListener('message', async () => {
  try {
    const next = parseProject(JSON.stringify(await idbGet(DB_KEY)))
    const { project, history } = useStore.getState()
    // Still loading, or a newer change made here is about to be saved.
    if (!project || unsaved()) return
    stored = next
    lastMerge = null
    useToast.getState().dismiss()
    useStore.setState({
      project: next,
      history: [...history, { project, label: 'Change from another tab' }].slice(-MAX_UNDO),
    })
  } catch {
    // Keep what this tab has.
  }
})
