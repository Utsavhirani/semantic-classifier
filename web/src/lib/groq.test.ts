import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyBrief } from './tree'
import { ask, waitTime } from './groq'
import { batches, changeMessage, checkMore, checkNew, planText } from './drafting'
import { pending, unfiled, useAi } from '../store/ai'
import { useDraft } from '../store/draft'
import { useStore } from '../store/project'
import { blankProject } from './tree'

vi.mock('idb-keyval', () => ({
  createStore: vi.fn(),
  get: vi.fn(),
  set: vi.fn(async () => {}),
}))

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const good = (content: string) => reply(200, { choices: [{ message: { content } }] })
const bad = (status: number, message = 'x') => reply(status, { error: { message } })
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const sent = (i: number) =>
  JSON.parse(fetchMock.mock.calls[i][1].body as string) as {
    reasoning_effort?: string
    messages: { content: string }[]
  }

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  useAi.getState().stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const call = (signal = new AbortController().signal, onWait = vi.fn()) =>
  ask('hi', { key: 'k', model: 'qwen/x', maxTokens: 9, signal, onWait })

describe('asking Groq', () => {
  it('reads wait times', () => {
    expect(waitTime('Please try again in 25.38s. Need more')).toBe(25380)
    expect(waitTime('try again in 1h2m3s.')).toBe(3723000)
    expect(waitTime('try again in 14m24s')).toBe(864000)
    expect(waitTime('try again in 450ms')).toBe(450)
    expect(waitTime('nope')).toBeNull()
  })

  it('waits out a per-minute limit, then goes on', async () => {
    fetchMock
      .mockResolvedValueOnce(bad(429, 'tokens per minute (OTPM). Please try again in 25s.'))
      .mockResolvedValueOnce(good('<think>hmm</think>done'))
    const onWait = vi.fn()
    const result = call(undefined, onWait)
    await vi.advanceTimersByTimeAsync(24_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await result).toBe('done')
    expect(onWait.mock.lastCall).toEqual([null])
    expect(sent(0).reasoning_effort).toBe('none')
  })

  it.each([
    [429, 'requests per day (RPD). Please try again in 14m24s.', /daily limit.*15 min/],
    [401, '', /API key/],
    [404, '', /any more/],
    [413, '', /larger/],
  ])('gives up at once on %i with a clear reason', async (status, message, expected) => {
    fetchMock.mockResolvedValue(bad(status, message))
    await expect(call()).rejects.toThrow(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries when the connection drops, but not forever', async () => {
    fetchMock.mockRejectedValue(new TypeError('failed'))
    const result = expect(call()).rejects.toThrow(/reach Groq/)
    await vi.advanceTimersByTimeAsync(10_000)
    await result
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('stops while waiting', async () => {
    fetchMock.mockResolvedValue(bad(429, 'try again in 60s'))
    const controller = new AbortController()
    const result = expect(call(controller.signal)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1000)
    controller.abort()
    await result
    await vi.advanceTimersByTimeAsync(90_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('writing a new classifier in the app', () => {
  const plan = planText('shop', [
    { id: 'chat', note: 'small talk' },
    { id: 'orders', note: 'order help' },
    { id: 'other', note: '' },
  ])
  const write = (path: string, n: number) =>
    `[${path}]\n${Array.from({ length: n }, (_, i) => `${path} ${'abcdefgh'[i]}${i * 7919}`).join('\n')}\n[end]`

  beforeEach(() => {
    useStore.setState({ project: blankProject() })
    useDraft.getState().setBrief({ ...emptyBrief(), about: 'shoe shop' })
    useDraft.getState().setWork('create', { perLabel: 40, replies: [''], changes: {}, filed: {} })
    useAi.getState().setKey(' k ', false)
  })

  it('keeps finished requests when one fails, and only asks for the rest next time', async () => {
    fetchMock.mockResolvedValueOnce(good(plan))
    await useAi.getState().suggestLabels()
    useDraft.getState().setWork('create', { perLabel: 5 })
    expect(pending('create')).toHaveLength(1)
    useDraft.getState().setWork('create', { perLabel: 40 })
    expect(pending('create')).toHaveLength(3)

    fetchMock.mockResolvedValueOnce(good(write('chat', 8))).mockResolvedValueOnce(bad(401))
    useDraft.getState().setWork('create', { perLabel: 40 })
    await useAi.getState().writeMessages('create')
    expect(useAi.getState().error?.message).toMatch(/API key/)
    expect(useAi.getState().run).toBeNull()
    expect(useDraft.getState().work.create.replies).toHaveLength(2)
    expect(sent(1).messages[0].content).toContain('- orders: order help')

    useDraft.getState().setWork('create', { perLabel: 10 })
    expect(
      pending('create')
        .flat()
        .map((l) => l.path[0]),
    ).toEqual(['orders', 'other'])
  })

  it('tops up labels that came back short, once', async () => {
    useDraft.getState().setWork('create', { perLabel: 5, replies: [plan] })
    fetchMock.mockImplementation(async () => good(write('chat', 5)))
    await useAi.getState().writeMessages('create')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(sent(1).messages[0].content).not.toContain('others:\n- chat')
    expect(pending('create').flat()).toHaveLength(2)
  })

  it('asks first, then designs the labels from the answers', async () => {
    fetchMock
      .mockResolvedValueOnce(good('Q: Can it refund?\nA: Yes'))
      .mockResolvedValueOnce(good(plan))
    await useAi.getState().askQuestions()
    expect(useDraft.getState().brief.details).toEqual([
      { question: 'Can it refund?', answer: 'Yes' },
    ])
    useDraft.getState().setBrief({ details: [{ question: 'Can it refund?', answer: 'Never' }] })
    await useAi.getState().suggestLabels()
    expect(sent(1).messages[0].content).toContain('Can it refund? Never')
  })

  it('has test messages filed again, and remembers what was already checked', async () => {
    const project = checkNew(emptyBrief(), 5, [plan, write('chat', 5)]).project!
    useStore.setState({ project })
    useDraft.getState().setWork('test_set', { perLabel: 5, replies: [''], picked: ['orders'] })
    fetchMock
      .mockResolvedValueOnce(good(write('orders', 5)))
      .mockResolvedValueOnce(good('1: orders\n2: chat\n3: orders\n4: orders\n5: unclear'))
    await useAi.getState().writeMessages('test_set')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(Object.values(useDraft.getState().work.test_set.filed)).toEqual([
      'orders',
      'chat',
      'orders',
      'orders',
      '',
    ])
    expect(unfiled('test_set')).toEqual([])
  })

  it('drops an answer that arrives after stopping', async () => {
    let answer: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const job = useAi.getState().suggestLabels()
    useAi.getState().stop()
    answer(good(plan))
    await job
    expect(useDraft.getState().work.create.replies).toEqual([''])
    expect(useAi.getState()).toMatchObject({ run: null, error: null })
  })
})

it('groups labels into requests of about 60 messages', () => {
  const sizes = (more: number, n: number) =>
    batches(Array.from({ length: n }, () => ({ more }))).map((b) => b.length)
  expect(sizes(20, 10)).toEqual([3, 3, 3, 1])
  expect(sizes(40, 2)).toEqual([1, 1])
  expect(sizes(100, 1)).toEqual([1])
  expect(sizes(5, 0)).toEqual([])
})

it('applies edits and deletions made while reviewing', () => {
  const text = `${planText('x', [
    { id: 'a', note: '' },
    { id: 'b', note: '' },
  ])}\n[a]\none\ntwo\n[b]\nthree\n[end]`
  let changes = changeMessage({}, ['a'], 'one', 'uno')
  changes = changeMessage(changes, ['a'], 'uno', 'eins') // an edited message edited again
  changes = changeMessage(changes, ['a'], 'two', null)
  const draft = checkNew(emptyBrief(), 1, [text], changes)
  expect(draft.added.map((e) => e.text)).toEqual(['eins', 'three'])

  // An edit is checked like any other message.
  const again = checkMore(draft.project!, 'test_set', [['b']], 1, ['[b]\nfive\n[end]'], {
    'b\nfive': 'three!',
  })
  expect(again.added).toEqual([])
})
