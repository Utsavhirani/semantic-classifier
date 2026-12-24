import {
  createStore,
  del as idbDel,
  entries as idbEntries,
  get as idbGet,
  set as idbSet,
  update as idbUpdate,
  type UseStore,
} from 'idb-keyval'
import { create } from 'zustand'
import { api, ApiError } from '../api/client'
import type { Project } from '../api/types'
import { newId } from '../lib/format'
import { blankProject, parseProject, trainingKey, uniqueName } from '../lib/tree'
import { useToast } from './toast'

// Every project has its own slot, and there is no list of them to keep in step: two tabs
// saving different projects never write to the same place.
const SLOT = 'semclf-project:'
const OPEN_KEY = 'semclf-open'
/** Where the only project and its runs were kept before there could be several. */
const OLD_PROJECT = 'semclf-project'
const OLD_RUNS = 'semclf-runs'
const MAX_UNDO = 50

const database = createStore('keyval-store', 'keyval') // idb-keyval's own
/** Commits without waiting for an answer, which never comes while the page is closing. */
const saveNow: UseStore = (mode, use) =>
  database(mode, (store) => {
    const done = use(store)
    store.transaction.commit()
    return done
  })

export const runsKey = (projectId: string) => `semclf-runs:${projectId}`

export interface Problem {
  message: string
  problems: string[]
}

export const toProblem = (e: unknown): Problem => ({
  message: e instanceof Error ? e.message : String(e),
  problems: e instanceof ApiError ? e.problems : [],
})

export interface Saved {
  id: string
  project: Project
  /** When it last changed. */
  at: number
}

interface State {
  /** The open project. Null while loading, and when every project was deleted. */
  project: Project | null
  projectId: string | null
  /** All projects as last saved. The open one may be a moment behind `project`. */
  projects: Record<string, Saved>
  /** Saved projects this version can't read. They are kept as they are. */
  unreadable: { id: string; raw: unknown }[]
  loaded: boolean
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
  open: (id: string) => void
  /** Adds projects next to the ones there are, and opens the first. Returns their names. */
  add: (projects: Project[], options?: { open?: boolean }) => string[]
  rename: (id: string, name: string) => void
  /** Returns a way to bring it back. */
  remove: (id: string) => () => void
  loadSample: () => Promise<string>
  markTrained: (project: Project) => void
}

let lastMerge: string | null = null
/** The version this tab last read or wrote. Anything else still needs saving. */
let stored: Project | null = null
/** Undo history of the projects that were open before, until the tab closes. */
const sessions = new Map<string, Pick<State, 'history' | 'trainedKey'>>()

// Storage can be blocked, and is missing in tests.
const attempt = <T>(fn: () => T): T | null => {
  try {
    return fn()
  } catch {
    return null
  }
}

/** Each tab has its own open project. A new tab starts with the one opened last. */
const remember = (id: string | null) => {
  for (const storage of [() => sessionStorage, () => localStorage])
    attempt(() => (id ? storage().setItem(OPEN_KEY, id) : storage().removeItem(OPEN_KEY)))
}
const remembered = () => [
  attempt(() => sessionStorage.getItem(OPEN_KEY)),
  attempt(() => localStorage.getItem(OPEN_KEY)),
]

const newest = (projects: Record<string, Saved>): Saved | undefined =>
  Object.values(projects).sort((a, b) => b.at - a.at)[0]

function readSaved(id: string, raw: unknown): Saved {
  const { project, at } = raw as Partial<Saved>
  return { id, project: parseProject(JSON.stringify(project)), at: typeof at === 'number' ? at : 0 }
}

/** Moves the project and runs of earlier versions into slots of their own. */
async function adoptOld(all: Map<IDBValidKey, unknown>) {
  const project = all.get(OLD_PROJECT)
  const runs = all.get(OLD_RUNS)
  // Fixed ids, so two tabs doing this at once end up with one copy.
  const slot = SLOT + 'first'
  if (project) {
    const there = all.get(slot) as Saved | undefined
    const same = there && JSON.stringify(there.project) === JSON.stringify(project)
    // Something is there already if a tab with the old version stayed open and saved again.
    const id = there && !same ? newId() : 'first'
    const saved = { id, project, at: Date.now() }
    if (!same) {
      await idbUpdate(SLOT + id, (old) => old ?? saved)
      all.set(SLOT + id, saved)
    }
  }
  if (Array.isArray(runs) && runs.length) {
    // Without a saved project, the runs were made with the untouched sample.
    const owner = project || all.has(slot) ? 'first' : 'sample'
    await idbUpdate<{ id: string }[]>(runsKey(owner), (old = []) => [
      ...old,
      ...runs.filter((r) => !old.some((o) => o.id === r.id)),
    ])
  }
  if (project) await idbDel(OLD_PROJECT)
  if (runs) await idbDel(OLD_RUNS)
}

let loading: Promise<void> | null = null

export const useStore = create<State>()((set, get) => {
  /** Puts the open project aside, with its undo history. */
  const leave = () => {
    if (unsaved()) save()
    const { projectId, history, trainedKey } = get()
    if (projectId) sessions.set(projectId, { history, trainedKey })
  }
  const enter = (saved: Saved | undefined) => {
    const before = saved && sessions.get(saved.id)
    stored = saved?.project ?? null
    lastMerge = null
    // Its Undo would act on the project that was open before.
    useToast.getState().dismiss()
    remember(saved?.id ?? null)
    set({
      project: saved?.project ?? null,
      projectId: saved?.id ?? null,
      history: before?.history ?? [],
      trainedKey: before?.trainedKey ?? null,
    })
  }

  const loadAll = async () => {
    set({ loadError: null })
    try {
      let readable = true
      const all = new Map<IDBValidKey, unknown>(
        await idbEntries(database).catch(() => {
          readable = false
          return []
        }),
      )
      if (all.has(OLD_PROJECT) || all.has(OLD_RUNS)) await adoptOld(all)
      const projects: Record<string, Saved> = {}
      const unreadable: State['unreadable'] = []
      for (const [key, raw] of all) {
        if (typeof key !== 'string' || !key.startsWith(SLOT) || !raw) continue
        const id = key.slice(SLOT.length)
        try {
          projects[id] = readSaved(id, raw)
        } catch {
          unreadable.push({ id, raw })
        }
      }
      if (!Object.keys(projects).length) {
        const project = await api.sampleProject()
        // If nothing could be read, something may still be there that must not be replaced.
        const id = readable && !unreadable.some((u) => u.id === 'sample') ? 'sample' : newId()
        const saved = { id, project, at: Date.now() }
        projects[id] = saved
        idbUpdate(SLOT + id, (old) => old ?? saved).then(
          () => tell(id),
          () => failed(id),
        )
      }
      if (get().loaded) return
      // Projects added while this was loading stay.
      const mine = { ...projects, ...get().projects }
      set({ projects: mine, unreadable, loaded: true })
      if (!get().project)
        enter(
          remembered()
            .map((id) => (id ? mine[id] : undefined))
            .find(Boolean) ?? newest(mine),
        )
    } catch (e) {
      set({ loadError: toProblem(e) })
    }
  }

  return {
    project: null,
    projectId: null,
    projects: {},
    unreadable: [],
    loaded: false,
    loadError: null,
    saveFailed: false,
    history: [],
    trainedKey: null,

    load: () => (loading ??= loadAll().finally(() => (loading = null))),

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

    open: (id) => {
      if (id === get().projectId || !get().projects[id]) return
      leave()
      enter(get().projects[id])
    },

    add: (list, { open = true } = {}) => {
      if (!list.length) return []
      if (unsaved()) save()
      const projects = { ...get().projects }
      const added = list.map((project, i) => {
        const taken = Object.values(projects).map((p) => p.project.name)
        const saved = {
          id: newId(),
          project: { ...project, name: uniqueName(project.name, taken) },
          // The first one counts as the newest.
          at: Date.now() - i,
        }
        projects[saved.id] = saved
        return saved
      })
      set({ projects, loaded: true, loadError: null })
      added.forEach(write)
      if (open || !get().projectId) {
        leave()
        enter(added[0])
      }
      return added.map((a) => a.project.name)
    },

    rename: (id, name) => {
      if (id === get().projectId)
        return get().edit('Rename project', (p) => ({ ...p, name }), { merge: 'project-name' })
      const saved = get().projects[id]
      if (!saved) return
      const renamed = (s: Saved) => ({ ...s, project: { ...s.project, name }, at: Date.now() })
      set({ projects: { ...get().projects, [id]: renamed(saved) } })
      // Changes what is stored now, in case another tab has saved a newer version.
      idbUpdate<Saved>(SLOT + id, (now) => renamed(now ?? saved)).then(
        () => tell(id),
        () => failed(id),
      )
    },

    remove: (id) => {
      const wasOpen = id === get().projectId
      if (wasOpen) leave()
      const { [id]: gone, ...rest } = get().projects
      set({ projects: rest })
      if (wasOpen) enter(newest(rest))
      idbDel(SLOT + id).then(
        () => tell(id),
        () => failed(id),
      )
      return () => {
        if (!gone || get().projects[id]) return
        set({ projects: { ...get().projects, [id]: gone } })
        write(gone)
        if (wasOpen) get().open(id)
      }
    },

    loadSample: async () => get().add([await api.sampleProject()])[0],

    markTrained: (project) => set({ trainedKey: trainingKey(project) }),
  }
})

/** Projects by name, with the open one as it is now. */
export function projectList({
  projects,
  projectId,
  project,
}: Pick<State, 'projects' | 'projectId' | 'project'>): Saved[] {
  return Object.values(projects)
    .map((s) => (s.id === projectId && project ? { ...s, project } : s))
    .sort((a, b) => a.project.name.localeCompare(b.project.name) || a.at - b.at)
}

export const startBlank = () => useStore.getState().add([blankProject()])[0]

// The browser owns the projects: save every change, and keep other open tabs on the same
// version so they don't overwrite each other. The first change is saved at once, and the
// ones that follow quickly (dragging a slider) are saved together.
const SAVE_EVERY = 250
const channel =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('semclf-projects')
    : null
let timer: ReturnType<typeof setTimeout> | undefined
const unsavedIds = new Set<string>()

function tell(id: string) {
  unsavedIds.delete(id)
  if (useStore.getState().saveFailed !== unsavedIds.size > 0)
    useStore.setState({ saveFailed: unsavedIds.size > 0 })
  channel?.postMessage(id)
}

function failed(id: string) {
  unsavedIds.add(id)
  useStore.setState({ saveFailed: true })
}

function write(saved: Saved) {
  idbSet(SLOT + saved.id, saved, saveNow).then(
    () => tell(saved.id),
    () => failed(saved.id),
  )
}

function unsaved() {
  const { project, projectId } = useStore.getState()
  return projectId !== null && project !== stored
}

function save() {
  const { project, projectId, projects } = useStore.getState()
  if (!project || !projectId) return
  stored = project
  clearTimeout(timer)
  timer = setTimeout(() => {
    timer = undefined
    if (unsaved()) save()
  }, SAVE_EVERY)
  const saved = { id: projectId, project, at: Date.now() }
  useStore.setState({ projects: { ...projects, [projectId]: saved } })
  write(saved)
}

useStore.subscribe(({ project }) => {
  if (project && unsaved() && timer === undefined) save()
})

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => unsaved() && save())
}

/** Another tab saved, renamed, added or deleted this project. */
export async function syncFromStorage(id: string): Promise<void> {
  const before = useStore.getState()
  let saved: Saved | null
  try {
    const raw = await idbGet(SLOT + id)
    saved = raw ? readSaved(id, raw) : null
  } catch {
    return // Keep what this tab has.
  }
  const { loaded, projects, projectId, project, history } = useStore.getState()
  const isOpen = id === projectId
  // Still loading, or a newer change made here is about to be saved.
  if (!loaded || (isOpen && unsaved())) return
  // It changed here while it was being read, so what was read may already be old.
  if (projects[id] !== before.projects[id]) return isOpen ? undefined : syncFromStorage(id)
  if (saved) {
    if (isOpen && project) {
      stored = saved.project
      lastMerge = null
      useToast.getState().dismiss()
      useStore.setState({
        project: saved.project,
        history: [...history, { project, label: 'Change from another tab' }].slice(-MAX_UNDO),
      })
    }
    useStore.setState({ projects: { ...projects, [id]: saved } })
    return
  }
  const { [id]: gone, ...rest } = projects
  if (!gone) return
  useStore.setState({ projects: rest })
  if (!isOpen) return
  // Undo history stays in case the other tab brings it back.
  sessions.set(id, { history, trainedKey: useStore.getState().trainedKey })
  const next = newest(rest)
  stored = next?.project ?? null
  lastMerge = null
  remember(next?.id ?? null)
  const session = next && sessions.get(next.id)
  useStore.setState({
    project: next?.project ?? null,
    projectId: next?.id ?? null,
    history: session?.history ?? [],
    trainedKey: session?.trainedKey ?? null,
  })
  useToast.getState().show(`“${gone.project.name}” was deleted in another tab`)
}

channel?.addEventListener('message', (e: MessageEvent<string>) => void syncFromStorage(e.data))
