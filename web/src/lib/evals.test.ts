import { describe, expect, it } from 'vitest'
import type { EvalItem, EvaluateResponse, Project } from '../api/types'
import { correctLabel, moveToTraining } from './fixing'
import { money, percent } from './format'
import { canReuse, describeSettings, makeRun, reuseSettings, testKey } from './runs'
import { addLabel, newNode, updateNode } from './tree'

const ex = (text: string, ...path: string[]) => ({ text, path, tags: ['t'] })
const project = (): Project => ({
  name: 'p',
  embedder: { kind: 'hashing', model: '512' },
  nodes: [newNode([], ['a', 'b'], 0.6), newNode(['b'], ['c', 'd'], 0.8)],
  examples: [ex('one', 'a'), ex('two', 'b', 'c'), ex('three', 'b', 'd')],
  test_set: [ex('four', 'a'), ex('five', 'b', 'c')],
})
const item = (text: string, ...gold: string[]): EvalItem => ({
  text,
  tags: [],
  gold,
  predicted: [],
  best_guess: ['a'],
  status: 'wrong',
  escalated_at: null,
  first_wrong_node: 'root',
})
const response = (source: 'project' | 'split', ...items: EvalItem[]) =>
  ({
    model_id: 'm',
    test_source: source,
    report: {
      n: items.length,
      items,
      end_to_end: { n: items.length },
      per_node: {},
      latency: null,
    },
  }) as unknown as EvaluateResponse

describe('fixing mistakes', () => {
  it('moves a test message to training instead of copying it', () => {
    const p = moveToTraining(project(), item('five', 'b', 'c'))
    expect(p.test_set.map((e) => e.text)).toEqual(['four'])
    expect(p.examples[3]).toEqual(ex('five', 'b', 'c'))
  })

  it('leaves the project alone when the message is gone', () => {
    const p = project()
    expect(moveToTraining(p, item('nope', 'a'))).toBe(p)
    expect(correctLabel(p, item('nope', 'a'), ['a'])).toBe(p)
  })

  it('corrects a label in either set', () => {
    expect(correctLabel(project(), item('four', 'a'), ['b', 'd']).test_set[0].path).toEqual([
      'b',
      'd',
    ])
    expect(correctLabel(project(), item('one', 'a'), ['b', 'd']).examples[0].path).toEqual([
      'b',
      'd',
    ])
  })
})

describe('runs', () => {
  it('knows when two runs used different test messages', () => {
    expect(testKey([ex('x', 'a')])).toBe(testKey([ex('x', 'a')]))
    expect(testKey([ex('x', 'a')])).not.toBe(testKey([ex('x', 'b')]))
  })

  it('counts held-out messages out of training', () => {
    const run = (s: 'project' | 'split') =>
      makeRun(project(), response(s, item('one', 'a')), 'i', 0, 'n')
    expect(run('project').trainingCount).toBe(3)
    expect(run('split').trainingCount).toBe(2)
  })

  it('brings settings back without touching messages, only for the same labels', () => {
    const run = makeRun(project(), response('project', item('four', 'a')), 'i', 0, 'n')
    let p = updateNode(project(), [], { method: 'logreg', threshold: 0.1 })
    p = { ...p, examples: [] }
    const back = reuseSettings(p, run)
    expect(back.nodes).toEqual(project().nodes)
    expect(back.examples).toEqual([])
    const other = addLabel(p, [], 'z')
    expect(canReuse(other, run)).toBe(false)
    expect(reuseSettings(other, run)).toBe(other)
  })

  it('summarises settings', () => {
    expect(describeSettings(project().nodes)).toEqual({
      methods: 'knn',
      thresholds: '0.60 to 0.80',
    })
  })
})

it('formats numbers', () => {
  expect([percent(1), percent(0.757), percent(0.5, 0), percent(null)]).toEqual([
    '100%',
    '75.7%',
    '50%',
    'n/a',
  ])
  expect([money(0.486), money(2000)]).toEqual(['$0.49', '$2,000'])
})
