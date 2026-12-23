import { beforeEach, expect, test, vi } from 'vitest'
import type { Prediction, Project } from '../api/types'
import { blankProject, parseProject } from '../lib/tree'
import { usePlayground } from './playground'
import { useStore } from './project'
import { useToast } from './toast'

const db = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(async () => {}) }))
vi.mock('idb-keyval', () => db)

beforeEach(() => {
  useStore.setState({ project: blankProject(), history: [] })
  useToast.setState({ toast: null })
})
const rename = (name: string, options?: { merge?: string; toast?: string }) =>
  useStore.getState().edit('Rename', (p) => ({ ...p, name }), options)

test('a toast undoes the change it names', () => {
  const before = useStore.getState().project
  rename('a', { toast: 'Renamed' })
  useToast.getState().toast!.undo!()
  expect(useStore.getState().project).toBe(before)
  expect(useToast.getState().toast).toBeNull()
})

test('a later change removes the toast, so its undo cannot hit the wrong change', () => {
  rename('a', { toast: 'Renamed' })
  rename('b')
  expect(useToast.getState().toast).toBeNull()
})

test('merged changes undo as one, and undo says what it undid', () => {
  const before = useStore.getState().project
  rename('a', { merge: 'name' })
  rename('ab', { merge: 'name' })
  expect(useStore.getState().undo()).toBe('Rename')
  expect(useStore.getState().project).toBe(before)
  expect(useStore.getState().undo()).toBeNull()
})

test('recent messages are unique, newest first and capped', () => {
  const prediction = { path: ['a'], escalated: false } as unknown as Prediction
  for (const text of ['1', '2', '3', '4', '5', '6', '7', '7', ' ']) {
    usePlayground.getState().send(text, null)
    usePlayground.getState().finish(usePlayground.getState().sent!, prediction)
  }
  expect(usePlayground.getState().recent.map((r) => r.text)).toEqual(['7', '6', '5', '4', '3', '2'])
})

test.each([{ threshold: 2 }, { threshold: 'high' }, { method: 'magic' }, { confidence: 'vibes' }])(
  'project files with bad block settings are refused: %o',
  (bad) => {
    const project = blankProject()
    const file = { ...project, nodes: project.nodes.map((n) => ({ ...n, ...bad })) }
    expect(() => parseProject(JSON.stringify(file))).toThrow(/Block 1/)
  },
)

test('loading never writes, and every version reached by edits or undo is saved', async () => {
  // Let the save timer of the previous test run out.
  await new Promise((resolve) => setTimeout(resolve, 600))
  vi.useFakeTimers()
  db.get.mockResolvedValue({ ...blankProject(), name: 'saved' })
  useStore.setState({ project: null })
  db.set.mockClear()
  await useStore.getState().load()
  vi.advanceTimersByTime(1000)
  expect(db.set).not.toHaveBeenCalled()

  const names = () => db.set.mock.calls.map((c) => (c as unknown as [string, Project])[1].name)
  rename('a')
  expect(names()).toEqual(['a']) // at once
  rename('b')
  rename('c')
  vi.advanceTimersByTime(1000)
  expect(names()).toEqual(['a', 'c']) // quick changes together
  for (let i = 0; i < 3; i++) useStore.getState().undo()
  vi.advanceTimersByTime(1000)
  expect(names().at(-1)).toBe('saved') // back to the loaded version
  vi.useRealTimers()
})
