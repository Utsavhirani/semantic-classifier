// Prompts the user runs in their own AI chat, and the checks on what comes back.
//
// Replies use plain text sections instead of JSON. A reply that is cut off, has text around
// it or lost its code block can still be read, and nothing needs escaping.

import type { Brief, EvalItem, Example, Path, Project } from '../api/types'
import { checkRows, MAX_TEXT } from './importing'
import {
  blankProject,
  cleanLabel,
  countExamples,
  leafPaths,
  MIN_EXAMPLES,
  newNode,
  nodeId,
  ROOT_ID,
  startsWith,
} from './tree'

export type Target = 'examples' | 'test_set'
export type Mode = 'create' | Target

/** Marks messages an AI wrote, so results can say what they were tested on. */
export const AI_TAG = 'ai-written'

// ---- prompts ----------------------------------------------------------------------

const about = (brief: Brief) =>
  [
    `What the bot does: ${brief.about.trim()}`,
    brief.audience.trim() && `Who writes to it: ${brief.audience.trim()}`,
    `Languages: ${brief.languages.trim() || 'English'}`,
    ...brief.details
      .filter((d) => d.answer.trim())
      .map((d) => `- ${d.question.trim()} ${d.answer.trim()}`),
  ]
    .filter(Boolean)
    .join('\n')

/** Real messages show the AI how people write. Kept out of the test prompt, like training data. */
const realMessages = (brief: Brief) => {
  const lines = brief.samples.split('\n').flatMap((l) => l.trim().slice(0, MAX_TEXT) || [])
  return lines.length
    ? `\nReal messages it received. Learn from what they ask and how they are written, but don't copy them:\n${lines
        .slice(0, 40)
        .map((l) => `- ${l}`)
        .join('\n')}\n`
    : ''
}

const FORMAT_RULES = `- Put the whole answer in one code block, with nothing before or after it.
- Write one message per line: no numbering, bullets, quotes or comments.
- Write the label lines exactly as shown, in square brackets.
- Finish with a line that says [end].`

const WRITING_RULES = `- Write what a customer would really type, not a description of it.
- Make about a third of each label's messages very short, one to four words, the way people type on a phone: no punctuation, sometimes a typo. Not every message is a full question.
- Vary the wording and tone of the rest. Don't reuse one sentence with a word swapped.
- Every message must clearly belong to its label and to no other label.
- Invent any names, order numbers and amounts. Never use real personal data.
- Keep each message under 300 characters.`

const LABEL_RULES = `Labels:
- Labels form a tree. A path like orders/cancel means "cancel" inside "orders".
- Cover everything people are likely to send, including messages that need no real work (greetings, thanks, small talk). Keep those under one top label, and messages that need work under one or more others.
- Use 5 to 15 final labels, at most 3 levels deep. Any label that is split needs at least two labels inside it.
- Labels must not overlap: two people should file the same message in the same place. If two would often be confused, make them one label.
- Use short lowercase names with underscores, such as payment_failed.`

const LABEL_LINE = `Write each final label on one line, in this form:
path: what belongs there | not: what looks similar but belongs elsewhere, and where | bot: what the bot does with it`

const LABEL_EXAMPLE = `chat/greeting: says hello and asks for nothing | not: a greeting followed by a request, which goes with the request | bot: greets back
chat/thanks: only says thank you | not: thanks followed by a request | bot: replies politely
orders/cancel: wants to stop an order that has not arrived | not: sending back a delivered item | bot: cancels it`

const QUESTION_RULES = `Ask the 3 to 5 questions whose answers would change the labels the most. Think about:
- what the bot can do itself, and what it must pass to a person
- which kinds of message are most common, and which are costly to get wrong
- where two kinds of message look alike but need different handling
Don't ask about anything the description already answers, or about technology.`

const THINK_LABELS = `1. List what the bot can do in response to a message: each different action, answer or handover.
2. List the kinds of message people really send, including unclear, angry and off-topic ones.
3. Messages that get the same response share a label. Messages that need different responses get different labels.
4. Find the pairs that are easiest to confuse, and decide the rule that separates them.`

/** Asks what the description leaves open, before any label is chosen. */
export function questionsPrompt(brief: Brief): string {
  return `I'm building a text classifier that sorts the messages a chatbot receives. Before you design its labels, find out what my description leaves open.

${about(brief)}
${realMessages(brief)}
${QUESTION_RULES}
For each question, suggest the answer you think is most likely for this bot, in one sentence.

Answer with only these lines:
Q: first question
A: likely answer
Q: second question
A: likely answer`
}

/** Only the labels, so they can be reviewed before any message is written. */
export function labelsPrompt(brief: Brief): string {
  return `I'm building a text classifier that sorts the messages a chatbot receives. Design its labels.

${about(brief)}
${realMessages(brief)}
First think it through, in at most 15 short lines:
${THINK_LABELS}
5. Name three unusual messages this bot could get. Make sure each has a label.

${LABEL_RULES}

Then give the labels in one code block. ${LABEL_LINE}

\`\`\`
name: short-project-name
[labels]
${LABEL_EXAMPLE}
[end]
\`\`\`

The labels above only show the format. Choose the ones this bot needs.`
}

/** A guided conversation, because an AI chat can ask, listen and correct itself. */
export function createPrompt(brief: Brief, perLabel: number): string {
  return `I'm building a text classifier that sorts the messages a chatbot receives. Help me design its labels and write its training messages, in three steps. Stop after step 1 and after step 2, and wait for my reply.

${about(brief)}
${realMessages(brief)}
STEP 1: QUESTIONS
${QUESTION_RULES}
Suggest a likely answer to each, so I can just confirm or correct it.

STEP 2: LABELS
Think it through first:
${THINK_LABELS}

${LABEL_RULES}

Try your labels on 8 varied messages this bot would really get, including vague ones, and fix any label that overlaps with another or leaves a message without a place. Then show me the labels, what the bot does with each, and the pairs that are easiest to confuse. Ask what I would change.

STEP 3: MESSAGES
When I agree with the labels, write ${perLabel} messages for every final label.
${WRITING_RULES}
- Where two labels are easy to confuse, include messages that show the difference.

Before you answer, reread the messages and fix any that would fit another label better.

Answer format for step 3 only:
${FORMAT_RULES}
- First give a name, then the list of final labels, then the messages. ${LABEL_LINE}

\`\`\`
name: short-project-name
[labels]
${LABEL_EXAMPLE}
[chat/greeting]
first message
second message
[chat/thanks]
first message
[end]
\`\`\`

The labels above only show the format. Choose the ones this bot needs.

Start with step 1 now.`
}

const labelList = (project: Project) =>
  leafPaths(project)
    .map((leaf) => {
      const note = project.brief?.notes[nodeId(leaf)]?.trim()
      return `- ${nodeId(leaf)}${note ? `: ${note}` : ''}`
    })
    .join('\n')

const answerShape = (targets: Path[]) => `Answer format:
${FORMAT_RULES}

\`\`\`
[${nodeId(targets[0] ?? ['label'])}]
first message
second message
[end]
\`\`\``

const SHOWN = 8

export function trainingPrompt(project: Project, targets: Path[], perLabel: number): string {
  const existing = targets
    .map((leaf) => {
      const own = project.examples.filter((e) => nodeId(e.path) === nodeId(leaf))
      // Spread over the list, because neighbours are often alike.
      const step = Math.max(1, own.length / SHOWN)
      const some = Array.from(
        { length: Math.min(SHOWN, own.length) },
        (_, i) => own[Math.floor(i * step)].text,
      )
      return some.length ? `[${nodeId(leaf)}]\n${some.join('\n')}` : ''
    })
    .filter(Boolean)
    .join('\n')
  return `I'm training a text classifier that sorts the messages a chatbot receives. Write more training messages for some of its labels.

${about(project.brief!)}
${realMessages(project.brief!)}
All labels:
${labelList(project)}

Write ${perLabel} new messages for each of these labels, and no others:
${targets.map((t) => `- ${nodeId(t)}`).join('\n')}

Rules:
${WRITING_RULES}
- Where two labels are easy to confuse, include messages that show the difference.
${existing ? `\nSome messages I already have. Write different ones:\n${existing}\n` : ''}
${answerShape(targets)}`
}

/** Never includes training messages: a test written after seeing them would be too easy. */
export function testPrompt(project: Project, targets: Path[], perLabel: number): string {
  return `I need to test a text classifier that sorts the messages a chatbot receives. Write test messages that show where it fails.

${about(project.brief!)}

All labels:
${labelList(project)}

Write ${perLabel} messages for each of these labels, and no others:
${targets.map((t) => `- ${nodeId(t)}`).join('\n')}

Rules:
- About half should be ordinary messages. Make the rest hard, using a mix of:
  - typos, slang, abbreviations and missing punctuation
  - only one to three words
  - vague or indirect wording that avoids the obvious keywords
  - a greeting, a thank you or a complaint wrapped around the real request
- File each message by what the person needs. A greeting followed by a request belongs with the request.
- A careful person must still be able to pick one right label for every message.
- Don't start messages the same way, and don't write variations of one sentence.
- Invent any names, order numbers and amounts. Never use real personal data.
- Keep each message under 300 characters.

${answerShape(targets)}`
}

/** Has messages filed again by an AI that isn't told which label they were written for. */
export function filingPrompt(project: Project, texts: string[]): string {
  return `Sort these messages, sent to a chatbot, under the right labels.

${about(project.brief!)}

Labels:
${labelList(project)}

File each message by what the person needs. If two labels fit equally well, or none does, write unclear.

Messages:
${texts.map((t, i) => `${i + 1}. ${t}`).join('\n')}

Answer with one line per message and nothing else: its number, a colon and the label.
1: path/of/label`
}

/** For two labels the classifier mixes up. */
export function separatePrompt(project: Project, [a, b]: [Path, Path], perLabel: number): string {
  return `I'm training a text classifier that sorts the messages a chatbot receives. It mixes up two labels. Write training messages that teach it the difference.

${about(project.brief!)}

All labels:
${labelList(project)}

It confuses these two:
- ${nodeId(a)}
- ${nodeId(b)}

Write ${perLabel} messages for each of the two.
- Choose situations where the labels are close, and let the wording show which one it is.
- Every message must still clearly belong to its own label.
${WRITING_RULES}

${answerShape([a, b])}`
}

// ---- reading replies --------------------------------------------------------------

interface Reply {
  name: string
  /** Labels listed in the reply, with what belongs there. */
  labels: { path: Path; note: string }[]
  messages: { path: Path; text: string }[]
  cutOff: boolean
}

const HEADING = /^[#*\s]*\[([^[\]]+)\][*\s]*:?$/
const cleanPath = (raw: string): Path => raw.split('/').map(cleanLabel).filter(Boolean)
const cleanLine = (raw: string) =>
  raw
    .trim()
    .replace(/^(?:[-*•]|\d{1,3}[.)])\s+/, '')
    .replace(/^["“]([^"“”]*)["”]$/, '$1')
    .trim()

export function readReply(input: string): Reply {
  const inside: string[] = []
  const all: string[] = []
  let fenced = false
  for (const line of input.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced
    else {
      all.push(line)
      if (fenced) inside.push(line)
    }
  }
  const useFence = inside.some((l) => HEADING.test(l.trim()))
  const reply: Reply = { name: '', labels: [], messages: [], cutOff: false }
  let section: Path | 'labels' | null = null
  let ended = false
  let lastIsMessage = false
  for (const raw of useFence ? inside : all) {
    const line = raw.trim()
    if (!line) continue
    const heading = HEADING.exec(line)?.[1].trim()
    if (heading) {
      lastIsMessage = false
      const lower = heading.toLowerCase()
      ended ||= lower === 'end'
      section = lower === 'end' ? null : lower === 'labels' ? 'labels' : cleanPath(heading)
    } else if (
      section === 'labels' ||
      (!section && !ended && reply.name && /^[^:]+: /.test(line))
    ) {
      // Some models go from the name straight to the list, without the [labels] line.
      const [, id, note] = /^([^:]+)(?::\s*(.*))?$/.exec(cleanLine(line)) ?? []
      const path = cleanPath(id ?? '')
      if (path.length && path.every((l) => /[\p{L}\p{N}]/u.test(l)))
        reply.labels.push({ path, note: note ?? '' })
    } else if (section) {
      const text = cleanLine(line)
      if (text) reply.messages.push({ path: section, text })
      lastIsMessage = !!text
    } else if (!reply.name) reply.name = /^name\s*:\s*(.+)$/i.exec(line)?.[1].trim() ?? ''
  }
  // A closed code block is complete even if the AI forgot the [end] line.
  reply.cutOff = section !== null && !(useFence && !fenced)
  // The last line may be half a message.
  if (reply.cutOff && lastIsMessage) reply.messages.pop()
  return reply
}

export function readQuestions(reply: string): Brief['details'] {
  const out: Brief['details'] = []
  for (const line of reply.split('\n')) {
    const [, kind, text] = /^[\s*#>-]*(Q|A)\d*[\s*]*[:.][\s*]*(.+)$/i.exec(line) ?? []
    if (!kind) continue
    if (kind.toUpperCase() === 'Q') out.push({ question: text.trim(), answer: '' })
    else if (out.length) out[out.length - 1].answer = text.trim()
  }
  return out
}

/** The label each message was filed under. Empty when the AI found it unclear. */
export function readFiling(project: Project, texts: string[], reply: string): Filed {
  const find = leafFinder(project)
  const filed: Filed = {}
  for (const line of reply.split('\n')) {
    const [, n, label] = /^\s*(\d+)\s*[:.)]\s*\[?([^\]]+?)\]?\s*$/.exec(line) ?? []
    const text = texts[Number(n) - 1]
    if (text === undefined) continue
    const leaf = find(cleanPath(label))
    filed[text] = leaf ? nodeId(leaf) : ''
  }
  return filed
}

// ---- checking ---------------------------------------------------------------------

/** Where a second look put each message, by its text. */
export type Filed = Record<string, string>

/** AIs often shorten orders/cancel to cancel. That is safe to read when only one label fits. */
function leafFinder(project: Project) {
  // Projects made elsewhere may use capitals or spaces, which replies are cleaned of.
  const leaves = new Map(leafPaths(project).map((p) => [nodeId(p.map(cleanLabel)), p]))
  return (path: Path): Path | undefined => {
    const id = nodeId(path)
    const ends = [...leaves].filter(([full]) => full.endsWith(`/${id}`))
    return leaves.get(id) ?? (ends.length === 1 ? ends[0][1] : undefined)
  }
}

/** Messages a second look would file elsewhere, or nowhere. */
export const doubts = (added: Example[], filed: Filed) =>
  added.filter((e) => filed[e.text] !== undefined && filed[e.text] !== nodeId(e.path))

/** Pairs of labels a test run confused, most often first. */
export function mixUps(items: EvalItem[]): { pair: [Path, Path]; count: number }[] {
  const found = new Map<string, { pair: [Path, Path]; count: number }>()
  for (const { gold, best_guess } of items) {
    if (nodeId(gold) === nodeId(best_guess)) continue
    const pair = [gold, best_guess].sort((a, b) => nodeId(a).localeCompare(nodeId(b)))
    const key = pair.map(nodeId).join('\n')
    const entry = found.get(key) ?? { pair: pair as [Path, Path], count: 0 }
    entry.count++
    found.set(key, entry)
  }
  return [...found.values()].sort((a, b) => b.count - a.count)
}

export interface Draft {
  /** Null when the labels can't form a classifier. */
  project: Project | null
  added: Example[]
  /** Things the AI should fix. */
  problems: string[]
  /** What was left out, for the user to know. */
  notes: string[]
  /** Asks the AI to fix the problems. Null when there are none. */
  followUp: string | null
  /** Labels that got less than half of what was asked for, and how many more they need. */
  missing: { path: Path; more: number }[]
}

/** Edits made while reviewing: the new text, or null for a deleted message. */
export type Changes = Record<string, string | null>

/** `shown` may itself be the result of an earlier edit. */
export function changeMessage(
  changes: Changes,
  path: Path,
  shown: string,
  next: string | null,
): Changes {
  const prefix = `${nodeId(path)}\n`
  const earlier = Object.keys(changes).find((k) => k.startsWith(prefix) && changes[k] === shown)
  return { ...changes, [earlier ?? prefix + shown]: next?.trim() || null }
}

const messages = (n: number) => `${n} ${n === 1 ? 'message' : 'messages'}`

function fillIn(
  project: Project,
  target: Target,
  wanted: Path[],
  perLabel: number,
  replies: Reply[],
  changes: Changes,
): Draft {
  const find = leafFinder(project)
  const unknown = new Map<string, number>()
  let long = 0
  const rows = replies
    .flatMap((r) => r.messages)
    .flatMap(({ path, text: written }, i) => {
      const leaf = find(path)
      const change = leaf && changes[`${nodeId(leaf)}\n${written}`]
      if (change === null) return []
      const text = change ?? written
      if (!leaf) unknown.set(nodeId(path), (unknown.get(nodeId(path)) ?? 0) + 1)
      else if (text.length > MAX_TEXT) long++
      else return [{ line: i + 1, text, path: leaf, tags: [AI_TAG] }]
      return []
    })
  const { added, duplicates, leaked } = checkRows(project, target, rows, null)

  const got = new Map<string, number>()
  for (const e of added) got.set(nodeId(e.path), (got.get(nodeId(e.path)) ?? 0) + 1)
  const short = wanted
    .map((path) => ({ path, id: nodeId(path), got: got.get(nodeId(path)) ?? 0 }))
    .filter((s) => s.got < perLabel / 2)

  const notes: string[] = []
  if (replies.some((r) => r.cutOff))
    notes.push('A reply stops before its [end] line, so its last line was left out.')
  for (const [id, n] of unknown)
    notes.push(`${messages(n)} left out: “${id}” isn’t one of the final labels.`)
  if (long) notes.push(`${messages(long)} left out for being longer than ${MAX_TEXT} characters.`)
  if (duplicates) notes.push(`${messages(duplicates)} left out as repeats.`)
  if (leaked)
    notes.push(
      `${messages(leaked)} left out for being too close to a ${target === 'examples' ? 'test' : 'training'} message.`,
    )
  const problems = short.map((s) => `${s.id} has ${s.got} usable of the ${perLabel} asked for.`)
  const followUp = short.length
    ? `Some messages are missing, repeated or under the wrong label. Write new ones, following the same rules:
${short.map((s) => `- ${s.id}: ${perLabel - s.got} more`).join('\n')}

Send only the new messages, under exactly these labels.

${answerShape([short[0].id.split('/')])}`
    : null
  return {
    project: { ...project, [target]: [...project[target], ...added] },
    added,
    problems,
    notes,
    followUp,
    missing: short.map((s) => ({ path: s.path, more: perLabel - s.got })),
  }
}

/** The project the labels in the replies describe, without its messages. */
export function readPlan(
  brief: Brief,
  texts: string[],
): { project: Project | null; problems: string[]; replies: Reply[] } {
  const replies = texts.map(readReply)
  const listed = replies.flatMap((r) => r.labels)
  const used = replies.flatMap((r) => r.messages.map((m) => m.path))
  // The label list decides. Without one, the message headings do.
  const paths = listed.length ? listed.map((l) => l.path) : used
  const blocks = new Map<string, { path: Path; labels: string[] }>([
    [ROOT_ID, { path: [], labels: [] }],
  ])
  for (const path of paths)
    path.forEach((label, i) => {
      const parent = path.slice(0, i)
      const block = blocks.get(nodeId(parent)) ?? { path: parent, labels: [] }
      if (!block.labels.includes(label)) block.labels.push(label)
      blocks.set(nodeId(parent), block)
    })

  const problems: string[] = []
  if (!paths.length)
    problems.push('No labels found. Each needs its own line, like [orders/cancel].')
  if (blocks.get(ROOT_ID)!.labels.includes(ROOT_ID))
    problems.push('“root” can’t be used as a top label.')
  if (paths.length)
    for (const { path, labels } of blocks.values())
      if (labels.length < 2)
        problems.push(
          path.length
            ? `“${nodeId(path)}” has only one label inside it (${labels[0]}). It needs at least two, or none.`
            : `There is only one top label (${labels[0]}). At least two are needed.`,
        )
  if (problems.length) return { project: null, problems, replies }

  const blank = blankProject()
  const notes = Object.fromEntries(
    listed.filter((l) => l.note).map((l) => [nodeId(l.path), l.note]),
  )
  return {
    project: {
      ...blank,
      name: replies.find((r) => r.name)?.name.slice(0, 60) || blank.name,
      nodes: [...blocks.values()].map((b) => newNode(b.path, b.labels)),
      brief: { ...brief, notes },
    },
    problems,
    replies,
  }
}

export function checkNew(
  brief: Brief,
  perLabel: number,
  texts: string[],
  changes: Changes = {},
): Draft {
  const { project, problems, replies } = readPlan(brief, texts)
  if (project && !replies.some((r) => r.messages.length))
    problems.push('There are labels but no messages.')
  if (!project || problems.length)
    return {
      project: null,
      added: [],
      problems,
      notes: [],
      missing: [],
      followUp: `I can't use that answer yet:
${problems.map((p) => `- ${p}`).join('\n')}

Send the whole answer again with this fixed: the name, the [labels] list, then the messages for every label, in one code block that finishes with [end]. Follow the same rules as before.`,
    }
  return fillIn(project, 'examples', leafPaths(project), perLabel, replies, changes)
}

export function checkMore(
  project: Project,
  target: Target,
  wanted: Path[],
  perLabel: number,
  texts: string[],
  changes: Changes = {},
): Draft {
  return fillIn(project, target, wanted, perLabel, texts.map(readReply), changes)
}

// ---- built-in AI ------------------------------------------------------------------

const ENOUGH: Record<Target, number> = { examples: MIN_EXAMPLES, test_set: 5 }

/** The labels the user chose, or else those short of messages, or else all. */
export function targetsFor(project: Project, target: Target, picked: string[] | null): Path[] {
  const leaves = leafPaths(project)
  if (picked) return leaves.filter((l) => picked.includes(nodeId(l)))
  const counts = countExamples(project[target])
  const weak = leaves.filter((l) => (counts.get(nodeId(l)) ?? 0) < ENOUGH[target])
  return weak.length ? weak : leaves
}

/** The label list as a reply, so edited labels go through the same reader. */
export const planText = (name: string, labels: { id: string; note: string }[]) =>
  `name: ${name}
[labels]
${labels.map((l) => `${l.id}: ${l.note}`).join('\n')}
[end]`

/**
 * Small models often nest a label on its own, like billing/insurance with nothing beside it.
 * A block needs two labels, so the inner name is dropped and its description says the rest.
 */
export function unnest(paths: Path[]): Path[] {
  const inside = (prefix: Path) =>
    new Set(paths.filter((p) => startsWith(p, prefix)).map((p) => p[prefix.length]))
  for (const path of paths)
    for (let i = 0; i < path.length; i++) {
      const outer = path.slice(0, i)
      if (inside(outer).size > 1 || (!i && path.length === 1)) continue
      return unnest(paths.map((p) => (startsWith(p, outer) ? [...outer, ...p.slice(i + 1)] : p)))
    }
  return paths
}

/** The labels of a reply, lifted where nested alone, with the descriptions still pointing right. */
export function tidyLabels(labels: Reply['labels']): { id: string; note: string }[] {
  const paths = unnest(labels.map((l) => l.path))
  const moved = labels
    .map((l, i) => [nodeId(l.path), nodeId(paths[i])])
    .filter(([from, to]) => from !== to)
  return labels.map((l, i) => ({
    id: nodeId(paths[i]),
    note: moved.reduce((note, [from, to]) => note.split(`(${from})`).join(`(${to})`), l.note),
  }))
}

/** About 60 short messages fill the 1,000 tokens a free key may receive each minute. */
const PER_REQUEST = 60

/** Groups labels into requests. Few big requests also save on the daily limit. */
export function batches<T extends { more: number }>(labels: T[]): T[][] {
  const out: T[][] = []
  let size = 0
  for (const label of labels) {
    if (!out.length || size + label.more > PER_REQUEST) {
      out.push([])
      size = 0
    }
    out[out.length - 1].push(label)
    size += label.more
  }
  return out
}
