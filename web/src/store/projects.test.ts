import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '../api/types'
import type { Run } from '../lib/runs'
import { blankProject, parseProjects, uniqueName } from '../lib/tree'

// A database that both "tabs" share, answering a little later like the real one.
const db = vi.hoisted(() => {
  const data = new Map<string, unknown>()
  const state = { broken: false }
  const run = async <T>(fn: () => T): Promise<T> => {
    // The order of requests is kept, so the work happens now and the answer comes later.
    if (state.broken) throw new Error('blocked')
    const result = structuredClone(fn())
    await Promise.resolve()
    return result
  }
  const copy = (v: unknown) => structuredClone(v)
  return {
    data,
    state,
    api: {
      createStore: () => null,
      get: (k: string) => run(() => data.get(k)),
      set: (k: string, v: unknown) => run(() => void data.set(k, copy(v))),
      del: (k: string) => run(() => void data.delete(k)),
      entries: () => run(() => [...data]),
      update: (k: string, fn: (old: unknown) => unknown) =>
        run(() => void data.set(k, copy(fn(copy(data.get(k)))))),
    },
  }
})
vi.mock('idb-keyval', () => db.api)

const storage = () => {
  const values = new Map<string, string>()
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  }
}

/** Delivers to the other tabs only, like the real one. */
class Channel {
  static all: Channel[] = []
  listeners: ((e: { data: unknown }) => void)[] = []
  name: string
  constructor(name: string) {
    this.name = name
    Channel.all.push(this)
  }
  addEventListener(_: string, fn: (e: { data: unknown }) => void) {
    this.listeners.push(fn)
  }
  postMessage(data: unknown) {
    for (const c of Channel.all)
      if (c !== this && c.name === this.name) c.listeners.forEach((fn) => fn({ data }))
  }
}

const named = (name: string): Project => ({ ...blankProject(), name })
const run = (id: string, at = 1) => ({ id, at, name: id }) as Run
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}
const stored = (id: string) =>
  (db.data.get(`semclf-project:${id}`) as { project: Project } | undefined)?.project.name

/** A fresh copy of every store, as in a new browser tab. */
async function tab() {
  vi.resetModules()
  const session = storage()
  vi.stubGlobal('sessionStorage', session)
  const { useStore, projectList } = await import('./project')
  const { deleteProject } = await import('./library')
  const { useRuns } = await import('./runs')
  const { useDraft } = await import('./draft')
  const { usePlayground } = await import('./playground')
  const { useToast } = await import('./toast')
  const { useAi } = await import('./ai')
  const store = useStore.getState
  return {
    store,
    session,
    deleteProject,
    runs: useRuns.getState,
    draft: useDraft.getState,
    playground: usePlayground.getState,
    toast: useToast.getState,
    ai: useAi,
    names: () => projectList(store()).map((p) => p.project.name),
    id: (name: string) =>
      projectList(store()).find((p) => p.project.name === name)?.id ?? `no ${name}`,
    rename: (name: string) => store().edit('Rename', (p) => ({ ...p, name })),
    load: async () => {
      await store().load()
      await settle()
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  db.data.clear()
  db.state.broken = false
  Channel.all = []
  vi.stubGlobal('window', { BroadcastChannel: Channel, addEventListener: () => {} })
  vi.stubGlobal('BroadcastChannel', Channel)
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(named('sample'))),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('several projects', () => {
  it('starts with the sample, and adds others without replacing it', async () => {
    const t = await tab()
    await t.load()
    expect(t.names()).toEqual(['sample'])
    t.store().add([named('clinic'), named('college')])
    expect(t.store().project!.name).toBe('clinic')
    await t.store().loadSample()
    expect(t.names()).toEqual(['clinic', 'college', 'sample', 'sample 2'])
    await settle()

    const again = await tab()
    await again.load()
    expect(again.names()).toEqual(['clinic', 'college', 'sample', 'sample 2'])
    // A new tab starts with the project opened last.
    expect(again.store().project!.name).toBe('sample 2')
  })

  it('saves every version, and a change made just before switching', async () => {
    const t = await tab()
    await t.load()
    const sample = t.store().projectId!
    t.rename('a')
    await settle()
    expect(stored(sample)).toBe('a') // at once
    t.rename('b')
    t.rename('c') // still waiting for the timer
    t.store().add([named('other')])
    await settle()
    expect(stored(sample)).toBe('c')
    vi.advanceTimersByTime(1000)
    await settle()
    expect(stored(sample)).toBe('c')
    expect(stored(t.store().projectId!)).toBe('other')
  })

  it('saves a change made just before opening another project', async () => {
    const t = await tab()
    await t.load()
    const sample = t.store().projectId!
    t.store().add([named('other')], { open: false })
    t.rename('a')
    t.rename('b') // still waiting for the timer
    t.store().open(t.id('other'))
    vi.advanceTimersByTime(1000)
    await settle()
    expect(stored(sample)).toBe('b')
    t.store().open(sample)
    expect(t.store().project!.name).toBe('b')
  })

  it('keeps undo history per project', async () => {
    const t = await tab()
    await t.load()
    const first = t.store().projectId!
    t.rename('changed')
    t.store().add([named('other')])
    expect(t.store().undo()).toBeNull()
    expect(t.store().project!.name).toBe('other')
    t.store().open(first)
    expect(t.store().undo()).toBe('Rename')
    expect(t.store().project!.name).toBe('sample')
  })

  it('does not let a toast undo a change in another project', async () => {
    const t = await tab()
    await t.load()
    t.store().edit('Rename', (p) => ({ ...p, name: 'x' }), { toast: 'Renamed' })
    t.store().add([named('other')])
    expect(t.toast().toast).toBeNull()
  })

  it('renames open and closed projects', async () => {
    const t = await tab()
    await t.load()
    const sample = t.store().projectId!
    t.store().add([named('other')])
    t.store().rename(sample, 'closed')
    t.store().rename(t.store().projectId!, 'open')
    expect(t.names()).toEqual(['closed', 'open'])
    await settle()
    expect(stored(sample)).toBe('closed')
    t.store().open(sample)
    expect(t.store().project!.name).toBe('closed')
  })

  it('deletes with the runs, opens another, and brings all of it back', async () => {
    const t = await tab()
    await t.load()
    t.store().add([named('clinic')])
    const clinic = t.store().projectId!
    await settle()
    t.runs().add(run('r1'), clinic)
    t.rename('clinic v2')
    await settle()
    await t.deleteProject(clinic)
    await settle()
    expect(t.names()).toEqual(['sample'])
    expect(t.store().project!.name).toBe('sample')
    expect([...db.data.keys()].filter((k) => k.includes(clinic))).toEqual([])

    t.toast().toast!.undo!()
    await settle()
    expect(t.store().project!.name).toBe('clinic v2')
    expect(t.runs().runs.map((r) => r.id)).toEqual(['r1'])
    expect(stored(clinic)).toBe('clinic v2')
    expect(t.store().undo()).toBe('Rename')
  })

  it('can delete the last project and start again', async () => {
    const t = await tab()
    await t.load()
    await t.deleteProject(t.store().projectId!)
    await settle()
    expect(t.store()).toMatchObject({ project: null, projectId: null, projects: {}, loaded: true })
    vi.advanceTimersByTime(1000)
    await settle()
    expect(db.data.size).toBe(0)
    t.store().add([named('new')])
    expect(t.store().project!.name).toBe('new')
  })

  it('keeps everything in memory and says so when the browser refuses to save', async () => {
    const t = await tab()
    await t.load()
    db.state.broken = true
    t.rename('edited')
    t.store().add([named('other')])
    await settle()
    expect(t.store().saveFailed).toBe(true)
    expect(t.names()).toEqual(['edited', 'other'])
    db.state.broken = false
    t.rename('other 9')
    vi.advanceTimersByTime(1000)
    await settle()
    // The first project still isn't saved, so the warning stays.
    expect(t.store().saveFailed).toBe(true)
    t.store().rename(t.id('edited'), 'edited again')
    await settle()
    expect(t.store().saveFailed).toBe(false)
  })
})

describe('what belongs to a project', () => {
  it('runs: each project shows its own, even if one finishes after switching', async () => {
    const t = await tab()
    await t.load()
    const sample = t.store().projectId!
    t.runs().add(run('s1'), sample)
    t.store().add([named('other')])
    // Finished while another project is open, and before its runs were read.
    t.runs().add(run('s2', 2), sample)
    await settle()
    expect(t.runs().runs).toEqual([])
    t.store().open(sample)
    await settle()
    expect(t.runs().runs.map((r) => r.id)).toEqual(['s2', 's1'])
  })

  it('a run added while the list is loading is not lost', async () => {
    const t = await tab()
    await t.load()
    const sample = t.store().projectId!
    t.runs().add(run('old'), sample)
    await settle()
    void t.runs().open(sample)
    t.runs().add(run('new', 2), sample)
    await settle()
    expect(t.runs().runs.map((r) => r.id)).toEqual(['new', 'old'])
  })

  it('drafts and the playground: put aside or cleared, but a new classifier carries on', async () => {
    const t = await tab()
    await t.load()
    const sample = t.store().projectId!
    t.draft().setWork('examples', { replies: ['for the sample'] })
    t.draft().setWork('create', { replies: ['new one'] })
    t.playground().send('hello', null)
    t.store().add([named('other')])
    expect(t.draft().work.examples.replies).toEqual([''])
    expect(t.draft().work.create.replies).toEqual(['new one'])
    expect(t.playground()).toMatchObject({ text: '', sent: null, recent: [] })
    t.store().open(sample)
    expect(t.draft().work.examples.replies).toEqual(['for the sample'])
  })

  it('AI drafting for a project stops when another is opened', async () => {
    const t = await tab()
    await t.load()
    const busy = { done: 0, total: 1, waitUntil: null }
    t.ai.setState({ run: { ...busy, mode: 'examples' } })
    t.store().add([named('other')])
    expect(t.ai.getState().run).toBeNull()
    t.ai.setState({ run: { ...busy, mode: 'create' } })
    t.store().add([named('third')])
    expect(t.ai.getState().run).not.toBeNull()
  })
})

describe('two tabs', () => {
  const both = async () => {
    const a = await tab()
    await a.load()
    a.store().add([named('one'), named('two')])
    await settle()
    const b = await tab()
    await b.load()
    return { a, b }
  }

  it('edit different projects without overwriting each other', async () => {
    const { a, b } = await both()
    b.store().open(b.id('two'))
    for (let i = 0; i < 5; i++) {
      a.rename(`one ${i}`)
      b.rename(`two ${i}`)
      vi.advanceTimersByTime(100)
      await settle()
    }
    vi.advanceTimersByTime(1000)
    await settle()
    expect(a.store().project!.name).toBe('one 4')
    expect(b.store().project!.name).toBe('two 4')
    expect(a.names()).toEqual(['one 4', 'sample', 'two 4'])
    expect(b.names()).toEqual(['one 4', 'sample', 'two 4'])
  })

  it('stay on the same version of the same project, and can undo what the other did', async () => {
    const { a, b } = await both()
    a.rename('from a')
    await settle()
    expect(b.store().project!.name).toBe('from a')
    expect(b.store().undo()).toBe('Change from another tab')
    vi.advanceTimersByTime(1000)
    await settle()
    expect(a.store().project!.name).toBe('one')
  })

  it('a change waiting to be saved is not replaced by one from the other tab', async () => {
    const { a, b } = await both()
    a.rename('a1')
    a.rename('a2') // still waiting for the timer
    b.rename('b')
    await settle()
    expect(a.store().project!.name).toBe('a2')
    vi.advanceTimersByTime(1000)
    await settle()
    expect([a.store().project!.name, b.store().project!.name]).toEqual(['a2', 'a2'])
  })

  it('a change made while the other tab’s version is being read is kept', async () => {
    const { a, b } = await both()
    const one = a.store().projectId!
    b.rename('from b')
    // b has saved, and a has asked for the new version but has no answer yet.
    const get = vi.spyOn(db.api, 'get')
    for (let i = 0; i < 30 && !get.mock.calls.length; i++) await Promise.resolve()
    expect(get).toHaveBeenCalled()
    get.mockRestore()
    a.rename('from a')
    await settle()
    vi.advanceTimersByTime(1000)
    await settle()
    expect(stored(one)).toBe('from a')
    expect([a.store().project!.name, b.store().project!.name]).toEqual(['from a', 'from a'])
  })

  it('move on when the open project is deleted elsewhere, and see it come back', async () => {
    const { a, b } = await both()
    const one = a.store().projectId!
    await a.deleteProject(one)
    await settle()
    expect(b.store().projectId).not.toBe(one)
    expect(b.store().project).not.toBeNull()
    expect(b.toast().toast!.message).toContain('“one” was deleted in another tab')
    vi.advanceTimersByTime(1000)
    await settle()
    expect(stored(one)).toBeUndefined() // not saved again by the other tab
    a.toast().toast!.undo!()
    await settle()
    expect(b.names()).toEqual(['one', 'sample', 'two'])
  })

  it('renaming a closed project does not undo newer edits from the tab that has it open', async () => {
    const { a, b } = await both()
    const two = b.id('two')
    b.store().open(two)
    b.store().edit('Edit', (p) => ({ ...p, embedder: { kind: 'hashing', model: '512' } }))
    a.store().rename(two, 'renamed')
    vi.advanceTimersByTime(1000)
    await settle()
    const now = b.store().project!
    expect([now.name, now.embedder.kind]).toEqual(['renamed', 'hashing'])
  })

  it('save runs for the same project at once without losing one', async () => {
    const { a, b } = await both()
    const one = a.store().projectId!
    a.runs().add(run('a'), one)
    b.runs().add(run('b'), one)
    await settle()
    expect(
      a
        .runs()
        .runs.map((r) => r.id)
        .sort(),
    ).toEqual(['a', 'b'])
    expect(
      b
        .runs()
        .runs.map((r) => r.id)
        .sort(),
    ).toEqual(['a', 'b'])
  })
})

describe('data from before', () => {
  it('moves the project and its runs over once', async () => {
    db.data.set('semclf-project', named('mine'))
    db.data.set('semclf-runs', [run('r')])
    const [a, b] = [await tab(), await tab()]
    await Promise.all([a.load(), b.load()])
    for (const t of [a, b]) {
      expect(t.names()).toEqual(['mine'])
      expect(t.runs().runs.map((r) => r.id)).toEqual(['r'])
    }
    expect([...db.data.keys()].sort()).toEqual(['semclf-project:first', 'semclf-runs:first'])
  })

  it('keeps runs made with the untouched sample', async () => {
    db.data.set('semclf-runs', [run('r')])
    const t = await tab()
    await t.load()
    expect(t.names()).toEqual(['sample'])
    expect(t.runs().runs).toHaveLength(1)
  })

  it('keeps both when a tab with the old version saved again', async () => {
    db.data.set('semclf-project', named('mine'))
    await (await tab()).load()
    db.data.set('semclf-project', named('edited in the old tab'))
    const t = await tab()
    await t.load()
    expect(t.names()).toEqual(['edited in the old tab', 'mine'])
  })

  it('never deletes or replaces what it cannot read', async () => {
    db.data.set('semclf-project:sample', { id: 'sample', project: { nodes: 'broken' }, at: 1 })
    db.data.set('semclf-project:ok', { id: 'ok', project: named('ok'), at: 1 })
    const t = await tab()
    await t.load()
    expect(t.names()).toEqual(['ok'])
    expect(t.store().unreadable.map((u) => u.id)).toEqual(['sample'])
    db.data.delete('semclf-project:ok')
    const u = await tab()
    await u.load()
    expect(u.names()).toEqual(['sample'])
    expect(db.data.get('semclf-project:sample')).toMatchObject({ project: { nodes: 'broken' } })
  })

  it('works without reading storage, and does not replace what may be there', async () => {
    db.data.set('semclf-project:sample', { id: 'sample', project: named('precious'), at: 1 })
    db.state.broken = true
    const t = await tab()
    await t.load()
    db.state.broken = false
    t.rename('edited')
    vi.advanceTimersByTime(1000)
    await settle()
    expect(stored('sample')).toBe('precious')
  })
})

describe('project files', () => {
  it('open one project or a download of all', () => {
    const [a, b] = [named('a'), named('b')]
    expect(parseProjects(JSON.stringify(a))).toEqual([a])
    expect(parseProjects(JSON.stringify({ projects: [a, b] }))).toEqual([a, b])
    expect(() => parseProjects('{"projects":[]}')).toThrow(/no projects/)
    expect(() => parseProjects('nope')).toThrow(/valid JSON/)
    expect(() => parseProjects(JSON.stringify({ projects: [a, {}] }))).toThrow(/nodes/)
  })

  it('get a name that is still free', () => {
    expect(uniqueName('Shop', [])).toBe('Shop')
    expect(uniqueName('Shop', ['Shop', 'Shop 2'])).toBe('Shop 3')
    expect(uniqueName('Shop 2', ['Shop 2'])).toBe('Shop 3')
    expect(uniqueName('Shop 2024', ['Shop 2024'])).toBe('Shop 2024 2')
  })
})
