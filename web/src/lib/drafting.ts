// Prompts the user runs in their own AI chat, and the checks on what comes back.
//
// Replies use plain text sections instead of JSON. A reply that is cut off, has text around
// it or lost its code block can still be read, and nothing needs escaping.

import type { Brief, Example, Path, Project } from '../api/types'
import { checkRows, MAX_TEXT } from './importing'
import { blankProject, cleanLabel, leafPaths, newNode, nodeId, ROOT_ID } from './tree'

export type Target = 'examples' | 'test_set'

/** Marks messages an AI wrote, so results can say what they were tested on. */
export const AI_TAG = 'ai-written'

// ---- prompts ----------------------------------------------------------------------

const about = (brief: Brief) =>
  [
    `What the bot does: ${brief.about.trim()}`,
    brief.audience.trim() && `Who writes to it: ${brief.audience.trim()}`,
    `Languages: ${brief.languages.trim() || 'English'}`,
  ]
    .filter(Boolean)
    .join('\n')

const FORMAT_RULES = `- Put the whole answer in one code block, with nothing before or after it.
- Write one message per line: no numbering, bullets, quotes or comments.
- Write the label lines exactly as shown, in square brackets.
- Finish with a line that says [end].`

const WRITING_RULES = `- Write what a customer would really type, not a description of it.
- Vary the length, wording, tone and sentence type. Don't reuse one sentence with a word swapped.
- Every message must clearly belong to its label and to no other label.
- Invent any names, order numbers and amounts. Never use real personal data.
- Keep each message under 300 characters.`

export function createPrompt(brief: Brief, perLabel: number): string {
  return `I'm building a text classifier that sorts the messages a chatbot receives. Design its labels and write training messages for them.

${about(brief)}

Labels:
- Labels form a tree. A path like orders/cancel means "cancel" inside "orders".
- Cover everything people are likely to send, including messages that need no real work (greetings, thanks, small talk). Keep those under one top label, and messages that need work under one or more others.
- Use 5 to 15 final labels, at most 3 levels deep. Any label that is split needs at least two labels inside it.
- Labels must not overlap: two people should file the same message in the same place.
- Use short lowercase names with underscores, such as payment_failed.

Messages:
- Write ${perLabel} messages for every final label.
${WRITING_RULES}

Answer format:
${FORMAT_RULES}
- First give a name, then list every final label with one line on what belongs there, then the messages.

\`\`\`
name: short-project-name
[labels]
chat/greeting: says hello and asks for nothing
chat/thanks: only says thank you
orders/cancel: wants to stop an order
[chat/greeting]
first message
second message
[chat/thanks]
first message
[end]
\`\`\`

The labels above only show the format. Choose the ones this bot needs.`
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
  let lastIsMessage = false
  for (const raw of useFence ? inside : all) {
    const line = raw.trim()
    if (!line) continue
    const heading = HEADING.exec(line)?.[1].trim()
    if (heading) {
      lastIsMessage = false
      const lower = heading.toLowerCase()
      section = lower === 'end' ? null : lower === 'labels' ? 'labels' : cleanPath(heading)
    } else if (section === 'labels') {
      const [, id, note] = /^([^:]+)(?::\s*(.*))?$/.exec(cleanLine(line)) ?? []
      const path = cleanPath(id ?? '')
      if (path.length) reply.labels.push({ path, note: note ?? '' })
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

// ---- checking ---------------------------------------------------------------------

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
}

const messages = (n: number) => `${n} ${n === 1 ? 'message' : 'messages'}`

function fillIn(
  project: Project,
  target: Target,
  wanted: Path[],
  perLabel: number,
  replies: Reply[],
): Draft {
  // Projects made elsewhere may use capitals or spaces, which replies are cleaned of.
  const leaves = new Map(leafPaths(project).map((p) => [nodeId(p.map(cleanLabel)), p]))
  const unknown = new Map<string, number>()
  let long = 0
  const rows = replies
    .flatMap((r) => r.messages)
    .flatMap(({ path, text }, i) => {
      const leaf = leaves.get(nodeId(path))
      if (!leaf) unknown.set(nodeId(path), (unknown.get(nodeId(path)) ?? 0) + 1)
      else if (text.length > MAX_TEXT) long++
      else return [{ line: i + 1, text, path: leaf, tags: [AI_TAG] }]
      return []
    })
  const { added, duplicates, leaked } = checkRows(project, target, rows, null)

  const got = new Map<string, number>()
  for (const e of added) got.set(nodeId(e.path), (got.get(nodeId(e.path)) ?? 0) + 1)
  const short = wanted
    .map((path) => ({ id: nodeId(path), got: got.get(nodeId(path)) ?? 0 }))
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
  }
}

export function checkNew(brief: Brief, perLabel: number, texts: string[]): Draft {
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
  else if (!used.length) problems.push('There are labels but no messages.')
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
  if (problems.length)
    return {
      project: null,
      added: [],
      problems,
      notes: [],
      followUp: `I can't use that answer yet:
${problems.map((p) => `- ${p}`).join('\n')}

Send the whole answer again with this fixed: the name, the [labels] list, then the messages for every label, in one code block that finishes with [end]. Follow the same rules as before.`,
    }

  const blank = blankProject()
  const notes = Object.fromEntries(
    listed.filter((l) => l.note).map((l) => [nodeId(l.path), l.note]),
  )
  const project: Project = {
    ...blank,
    name: replies.find((r) => r.name)?.name.slice(0, 60) || blank.name,
    nodes: [...blocks.values()].map((b) => newNode(b.path, b.labels)),
    brief: { ...brief, notes },
  }
  return fillIn(project, 'examples', leafPaths(project), perLabel, replies)
}

export function checkMore(
  project: Project,
  target: Target,
  wanted: Path[],
  perLabel: number,
  texts: string[],
): Draft {
  return fillIn(project, target, wanted, perLabel, texts.map(readReply))
}
