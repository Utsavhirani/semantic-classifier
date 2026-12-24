import { describe, expect, it } from 'vitest'
import type { Brief, EvalItem, Project } from '../api/types'
import {
  AI_TAG,
  checkMore,
  checkNew,
  createPrompt,
  doubts,
  filingPrompt,
  labelsPrompt,
  mixUps,
  readFiling,
  readQuestions,
  readReply,
  tidyLabels,
  unnest,
  testPrompt,
  trainingPrompt,
} from './drafting'
import { importExamples } from './importing'
import { SimilarIndex } from './similar'
import * as t from './tree'

const brief: Brief = {
  about: 'Shoe shop help',
  audience: '',
  languages: '',
  details: [],
  samples: '',
  notes: {},
}
const GOOD = `Sure! Here it is:
\`\`\`
name: shoe-bot
[labels]
chat/greeting: says hello
chat/thanks: says thank you
orders: wants something done
[chat/greeting]
hi there
- good morning
[Chat / Thanks]
1. thanks a lot
"cheers mate"
[orders]
where are my shoes
please cancel it: now
[end]
\`\`\`
Let me know if you want more!`

const made = () => checkNew(brief, 2, [GOOD]).project!

describe('reading a reply', () => {
  it('ignores text around the code block and list decoration', () => {
    const r = readReply(GOOD)
    expect(r.name).toBe('shoe-bot')
    expect(r.cutOff).toBe(false)
    expect(r.labels[0]).toEqual({ path: ['chat', 'greeting'], note: 'says hello' })
    expect(r.messages.map((m) => m.text)).toEqual([
      'hi there',
      'good morning',
      'thanks a lot',
      'cheers mate',
      'where are my shoes',
      'please cancel it: now',
    ])
  })

  it('reads the same without the code block, as chat pages often copy it', () => {
    expect(readReply(GOOD.replace(/```/g, ''))).toEqual(readReply(GOOD))
  })

  it('drops the half-written last line of a reply that was cut off', () => {
    const r = readReply('```\n[a]\none\ntwo\nthr')
    expect(r.cutOff).toBe(true)
    expect(r.messages.map((m) => m.text)).toEqual(['one', 'two'])
    expect(readReply('```\n[a]\none\ntwo\n```').cutOff).toBe(false)
  })
})

describe('a new classifier', () => {
  it('becomes a valid project that survives saving', () => {
    const d = checkNew(brief, 2, [GOOD])
    expect(d).toMatchObject({ problems: [], notes: [], followUp: null })
    expect(t.parseProject(JSON.stringify(d.project))).toEqual(d.project)
    expect(t.leafPaths(d.project!).map(t.nodeId)).toEqual([
      'chat/greeting',
      'chat/thanks',
      'orders',
    ])
    expect(t.emptyLeaves(d.project!)).toEqual([])
    expect(d.project!.examples.every((e) => e.tags.includes(AI_TAG))).toBe(true)
    expect(d.project!.brief!.notes['orders']).toBe('wants something done')
  })

  it('asks for the whole answer again when the labels cannot work', () => {
    for (const bad of [
      'I cannot do that.',
      '[a/b]\nx\n[c]\ny\n[end]', // a has one label inside
      '[a]\nx\n[end]',
      '[root]\nx\n[b]\ny\n[end]',
      '[labels]\na: x\nb: y\n[end]',
    ]) {
      const d = checkNew(brief, 1, [bad])
      expect(d.project).toBeNull()
      expect(d.followUp).toContain('whole answer again')
    }
  })

  it('asks for what is missing and accepts it as a second reply', () => {
    const short = '[labels]\na: x\nb: y\n[a]\none\ntwo\nthree\nfour\n[b]\nfi'
    const d = checkNew(brief, 4, [short])
    expect(d.followUp).toContain('- b: 4 more')
    expect(d.followUp).not.toContain('- a:')
    const fixed = checkNew(brief, 4, [short, '[b]\nfive\nsix\nseven\neight\n[end]'])
    expect(fixed.followUp).toBeNull()
    expect(fixed.added).toHaveLength(8)
  })

  it('leaves out messages filed under a label that is not in the list', () => {
    const d = checkNew(brief, 1, [
      '[labels]\na/x\na/y\nb\n[a]\nlost\n[a/x]\n1a\n[a/y]\n2b\n[b]\n3c\n[end]',
    ])
    expect(d.added).toHaveLength(3)
    expect(d.notes.join()).toMatch(/“a” isn’t one of the final labels/)
  })
})

describe('more messages', () => {
  it('keeps near-repeats of training messages out of the test set', () => {
    const reply = '[orders]\nWhere are my shoes?!\nwhere are my shoes pls\nparcel never came\n[end]'
    const d = checkMore(made(), 'test_set', [['orders']], 1, [reply])
    expect(d.added.map((e) => e.text)).toEqual(['parcel never came'])
    expect(d.notes.join()).toMatch(/2 messages left out for being too close to a training/)
  })

  it('matches labels of projects that use capitals and spaces', () => {
    const p: Project = { ...t.blankProject(), nodes: [t.newNode([], ['Big Deal', 'other'])], brief }
    const d = checkMore(p, 'examples', [['Big Deal']], 1, ['[big deal]\nyo\n[end]'])
    expect(d.added[0].path).toEqual(['Big Deal'])
  })
})

describe('prompts', () => {
  it('never show training messages to the test writer, or test messages to anyone', () => {
    const p = { ...made(), test_set: [{ text: 'secret test', path: ['orders'], tags: [] }] }
    const leaves = t.leafPaths(p)
    expect(trainingPrompt(p, leaves, 5)).toContain('where are my shoes')
    expect(trainingPrompt(p, leaves, 5)).not.toContain('secret test')
    for (const e of [...p.examples, ...p.test_set])
      expect(testPrompt(p, leaves, 5)).not.toContain(e.text)
  })

  it('carry the description and what belongs under each label', () => {
    expect(createPrompt(brief, 7)).toMatch(/Shoe shop help[^]*write 7 messages/)
    expect(testPrompt(made(), [['orders']], 5)).toContain('- chat/greeting: says hello')
  })
})

it('renaming a label keeps its description', () => {
  const p = t.renameLabel(made(), ['chat'], 'talk')
  expect(p.brief!.notes['talk/greeting']).toBe('says hello')
})

it('tells near-repeats from different messages', () => {
  const index = new SimilarIndex(['cancel my order', 'मेरा ऑर्डर कहाँ है', '👍'])
  expect(index.has('Cancel my order, please')).toBe(true)
  expect(index.has('cancel my subscription')).toBe(false)
  expect(index.has('मेरा ऑर्डर कहाँ है?')).toBe(true)
  expect(index.has('👎')).toBe(false)
})

it('file imports skip near-repeats across the two sets too', () => {
  const r = importExamples(made(), 'test_set', 'where are my shoes??', 'text', ['orders'])
  expect(r).toMatchObject({ added: [], leaked: 1 })
})

it('reads a label list without its [labels] line, and ignores stray brackets', () => {
  const r = readReply('```\nname: x\na/b: one\n[\nc: two\n]\n[end]\n```\nNote: hope this helps')
  expect(r.labels.map((l) => t.nodeId(l.path))).toEqual(['a/b', 'c'])
})

it('lifts labels that are nested alone', () => {
  const lift = (...ids: string[]) => unnest(ids.map((i) => i.split('/'))).map(t.nodeId)
  expect(lift('chat/hi', 'chat/bye', 'billing/insurance')).toEqual([
    'chat/hi',
    'chat/bye',
    'billing',
  ])
  expect(lift('all/a', 'all/b')).toEqual(['a', 'b'])
  expect(lift('a/b/c', 'd')).toEqual(['a', 'd'])
  expect(lift('a/b/x', 'a/b/y', 'd')).toEqual(['a/x', 'a/y', 'd'])
  expect(lift('a')).toEqual(['a'])
  expect(lift('hours/other', 'other')).toEqual(['hours', 'other'])
  expect(lift('a/x', 'a/y', 'b/x', 'b/y')).toEqual(['a/x', 'a/y', 'b/x', 'b/y'])
})

describe('the second look', () => {
  const p = made()
  const added = p.examples

  it('finds messages filed elsewhere or nowhere, and accepts shortened labels', () => {
    const texts = added.map((e) => e.text)
    const reply = `Here you go:
1: chat/greeting
2. [thanks]
3: chat/thanks
4: unclear
5: orders
99: orders`
    const filed = readFiling(p, texts, reply)
    expect(filed['good morning']).toBe('chat/thanks')
    expect(doubts(added, filed).map((e) => e.text)).toEqual(['good morning', 'cheers mate'])
    // Not answered, so not doubted.
    expect(filed['please cancel it: now']).toBeUndefined()
  })

  it('never says which label a message was written for', () => {
    const prompt = filingPrompt(p, ['hi there'])
    expect(prompt).toContain('1. hi there')
    expect(prompt).not.toMatch(/hi there.*greeting/)
  })
})

it('reads shortened labels only when one label fits', () => {
  const plan =
    '[labels]\nshop/orders/status: x\nshop/orders/cancel: x\nshop/help: x\nold/help: x\nold/bye: x\n'
  const d = checkNew(brief, 1, [`${plan}[orders/status]\nwhere is it\n[help]\nhelp me\n[end]`])
  expect(d.added.map((e) => t.nodeId(e.path))).toEqual(['shop/orders/status'])
  expect(d.notes.join()).toContain('“help” isn’t one of the final labels')
})

it('reads questions with or without decoration', () => {
  expect(
    readQuestions(
      'Sure:\n**Q1:** Can it book?\n**A:** Yes: always\n- Q: Who pays?\nQ: Third\nA: ok',
    ),
  ).toEqual([
    { question: 'Can it book?', answer: 'Yes: always' },
    { question: 'Who pays?', answer: '' },
    { question: 'Third', answer: 'ok' },
  ])
})

it('keeps descriptions pointing at labels that were lifted', () => {
  const { labels } = readReply(
    '[labels]\nhelp/how: asks how | not: money (billing/dispute)\nchat/hi: hi\nchat/bye: bye\nbilling/dispute: wrong bill\n[end]',
  )
  expect(tidyLabels(labels)[0]).toEqual({ id: 'help', note: 'asks how | not: money (billing)' })
})

it('counts mix-ups in both directions as one pair', () => {
  const item = (gold: string, best_guess: string) =>
    ({ gold: gold.split('/'), best_guess: best_guess.split('/') }) as EvalItem
  expect(mixUps([item('a', 'a'), item('c', 'a'), item('b/x', 'a'), item('a', 'b/x')])).toEqual([
    { pair: [['a'], ['b', 'x']], count: 2 },
    { pair: [['a'], ['c']], count: 1 },
  ])
})

it('uses answers and real messages, but never shows real messages to the test writer', () => {
  const p = made()
  p.brief = {
    ...p.brief!,
    details: [
      { question: 'Can it refund?', answer: 'No, staff do' },
      { question: 'Skipped?', answer: ' ' },
    ],
    samples: 'shoe too tight\n\nsize 9 pls',
  }
  const leaves = t.leafPaths(p)
  for (const prompt of [
    labelsPrompt(p.brief),
    createPrompt(p.brief, 5),
    trainingPrompt(p, leaves, 5),
  ]) {
    expect(prompt).toContain('Can it refund? No, staff do')
    expect(prompt).not.toContain('Skipped?')
    expect(prompt).toContain('- shoe too tight\n- size 9 pls')
  }
  expect(testPrompt(p, leaves, 5)).toContain('No, staff do')
  expect(testPrompt(p, leaves, 5)).not.toContain('too tight')
  expect(t.parseProject(JSON.stringify(p)).brief).toEqual(p.brief)
})

it('opens projects saved before questions and real messages existed', () => {
  const old = { ...made(), brief: { about: 'x', audience: '', languages: '', notes: {} } }
  expect(t.parseProject(JSON.stringify(old)).brief).toMatchObject({ details: [], samples: '' })
})
