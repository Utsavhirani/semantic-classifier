import { describe, expect, it } from 'vitest'
import { parseError } from '../api/client'
import type { Project } from '../api/types'
import { formatOf, importExamples, parseCsv } from './importing'
import { layoutTree } from './layout'
import * as t from './tree'

const ex = (text: string, ...path: string[]) => ({ text, path, tags: [] })

const project = (): Project => ({
  name: 'p',
  embedder: { kind: 'hashing', model: '512' },
  nodes: [
    t.newNode([], ['chat', 'work', 'other']),
    t.newNode(['work'], ['billing', 'order'], 0.8),
    t.newNode(['work', 'billing'], ['refund', 'invoice']),
  ],
  examples: [
    ex('hi', 'chat'),
    ex('refund me', 'work', 'billing', 'refund'),
    ex('send invoice', 'work', 'billing', 'invoice'),
    ex('where is it', 'work', 'order'),
    ex('hmm', 'other'),
  ],
  test_set: [ex('money back', 'work', 'billing', 'refund')],
})

/** Every message must sit on a leaf and every block must hang off the tree. */
const expectValid = (p: Project) => expect(() => t.parseProject(JSON.stringify(p))).not.toThrow()

describe('tree operations', () => {
  it('lists leaves in tree order', () => {
    expect(t.leafPaths(project()).map(t.nodeId)).toEqual([
      'chat',
      'work/billing/refund',
      'work/billing/invoice',
      'work/order',
      'other',
    ])
  })

  it('counts messages at every level', () => {
    const counts = t.countExamples(project().examples)
    expect(counts.get('work')).toBe(3)
    expect(counts.get('work/billing')).toBe(2)
  })

  it('renames a label through blocks, training and test messages', () => {
    const p = t.renameLabel(project(), ['work', 'billing'], 'money')
    expectValid(p)
    expect(t.findNode(p, ['work', 'money'])?.labels).toEqual(['refund', 'invoice'])
    expect(p.test_set[0].path).toEqual(['work', 'money', 'refund'])
  })

  it('only renames the label at the given place', () => {
    let p = t.addLabel(project(), [], 'billing')
    p = t.renameLabel(p, ['billing'], 'x')
    expect(t.findNode(p, ['work'])?.labels).toContain('billing')
  })

  it('removes a label with everything below it', () => {
    const p = t.removeLabel(project(), ['work'])
    expectValid(p)
    expect(p.nodes).toHaveLength(1)
    expect(p.examples).toHaveLength(2)
    expect(p.test_set).toHaveLength(0)
  })

  it('keeps at least two labels in a block', () => {
    const p = project()
    expect(t.canRemoveLabel(p, ['work', 'order'])).toBe(false)
    expect(t.removeLabel(p, ['work', 'order'])).toBe(p)
  })

  it('splits a leaf and files its messages under the first subtype', () => {
    const p = t.splitLeaf(project(), ['work', 'order'], ['status', 'cancel'])
    expectValid(p)
    expect(p.examples[3].path).toEqual(['work', 'order', 'status'])
    expect(t.findNode(p, ['work', 'order'])?.threshold).toBe(0.8)
    expect(t.emptyLeaves(p)).toEqual([['work', 'order', 'cancel']])
  })

  it('merges a block and keeps its messages', () => {
    const p = t.mergeBlock(project(), ['work'])
    expectValid(p)
    expect(p.examples).toHaveLength(5)
    expect(p.examples[1].path).toEqual(['work'])
  })

  it('drops parameters when the method changes', () => {
    let p = t.updateNode(project(), [], { params: { k: 9 } })
    p = t.updateNode(p, [], { threshold: 0.7 })
    expect(p.nodes[0].params).toEqual({ k: 9 })
    p = t.updateNode(p, [], { method: 'logreg' })
    expect(p.nodes[0].params).toEqual({})
  })

  it('validates label names', () => {
    const p = project()
    expect(t.labelProblem(p, [], ' ')).toBeTruthy()
    expect(t.labelProblem(p, [], 'a/b')).toBeTruthy()
    expect(t.labelProblem(p, [], 'root')).toBeTruthy()
    expect(t.labelProblem(p, [], 'Chat')).toBeTruthy()
    expect(t.labelProblem(p, [], 'chat', 'chat')).toBeNull()
    expect(t.cleanLabel(' Double  Charge ')).toBe('double_charge')
  })

  it('needs retraining for messages and methods, not thresholds or test messages', () => {
    const p = project()
    const key = t.trainingKey(p)
    expect(t.trainingKey(t.updateNode(p, [], { threshold: 0.1 }))).toBe(key)
    expect(t.trainingKey({ ...p, test_set: [] })).toBe(key)
    expect(t.trainingKey(t.updateNode(p, [], { method: 'logreg' }))).not.toBe(key)
    expect(t.trainingKey({ ...p, examples: p.examples.slice(1) })).not.toBe(key)
  })

  it('rejects broken project files with a reason', () => {
    expect(() => t.parseProject('{')).toThrow(/JSON/)
    expect(() => t.parseProject('{}')).toThrow(/nodes/)
    const orphan = { nodes: [t.newNode([], ['a', 'b']), t.newNode(['c'], ['d', 'e'])] }
    expect(() => t.parseProject(JSON.stringify(orphan))).toThrow(/connected/)
    const bad = { ...project(), examples: [ex('x', 'work')] }
    expect(() => t.parseProject(JSON.stringify(bad))).toThrow(/unknown label/)
  })
})

describe('import', () => {
  it('parses quoted CSV', () => {
    expect(parseCsv('a,"b, ""c""\nd"\r\ne,f')).toEqual([
      { line: 1, cells: ['a', 'b, "c"\nd'] },
      { line: 3, cells: ['e', 'f'] },
    ])
  })

  it('reads CSV with or without a header, in any column order', () => {
    const a = importExamples(project(), 'examples', 'path,text\nwork/order,late', 'csv', null)
    const b = importExamples(project(), 'examples', 'late,work/order', 'csv', null)
    expect(a.added).toEqual([ex('late', 'work', 'order')])
    expect(b.added).toEqual(a.added)
  })

  it('counts duplicates, keeps test messages out of training and reports bad rows', () => {
    const input = 'HI\nnew one\nnew  one\nMoney back\n'
    const r = importExamples(project(), 'examples', input, 'text', ['chat'])
    expect(r.added.map((e) => e.text)).toEqual(['new one'])
    expect(r).toMatchObject({ duplicates: 2, leaked: 1, errors: [] })

    const bad = importExamples(project(), 'examples', 'a,work\nb,\nc,nope', 'csv', null)
    expect(bad.added).toEqual([])
    expect(bad.errors).toHaveLength(3)
  })

  it('reads JSONL and survives broken lines', () => {
    const input = '{"text":"yo","path":["chat"],"tags":["hard"]}\nnope\nnull'
    const r = importExamples(project(), 'examples', input, 'jsonl', null)
    expect(r.added).toEqual([{ text: 'yo', path: ['chat'], tags: ['hard'] }])
    expect(r.errors).toHaveLength(2)
  })

  it('picks the format from the file name', () => {
    expect([formatOf('a.CSV'), formatOf('a.jsonl'), formatOf('a.txt')]).toEqual([
      'csv',
      'jsonl',
      'text',
    ])
  })
})

it('lays out one row per leaf without overlaps', () => {
  const placed = layoutTree(project())
  const spots = placed.map((p) => `${p.x},${p.y}`)
  expect(new Set(spots).size).toBe(placed.length)
  expect(placed.filter((p) => !p.isBlock)).toHaveLength(5)
})

it('reads every error shape the server sends', () => {
  expect(parseError(422, { detail: { message: 'm', problems: ['a'] } })).toMatchObject({
    message: 'm',
    problems: ['a'],
  })
  expect(parseError(422, { detail: [{ msg: 'bad' }] }).problems).toEqual(['bad'])
  expect(parseError(500, null).message).toMatch(/not responding/)
})
