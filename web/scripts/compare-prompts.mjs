// Compares drafting prompts with a real Groq model, using the app's own prompt code.
//
//   node scripts/compare-prompts.mjs <output folder> [step ...]      (from web/)
//
// Needs GROQ_API_KEY in the environment or in .env. Every reply is saved, so a rerun only
// sends what is missing. Score the results with scripts/score_drafts.py.

import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'

const MAX_REQUESTS = 60 // for the whole output folder, retries included
const TOKENS_PER_MINUTE = 1000
const MODEL = process.env.GROQ_MODEL ?? 'qwen/qwen3.8-27b'
const root = path.resolve(import.meta.dirname, '../..')
const [outArg, ...only] = process.argv.slice(2)
if (!outArg) throw new Error('Give an output folder.')
const out = path.resolve(outArg)
fs.mkdirSync(out, { recursive: true })

const env = path.join(root, '.env')
const key =
  process.env.GROQ_API_KEY ??
  (fs.existsSync(env) &&
    /^GROQ_API_KEY\s*=\s*["']?([^"'\s]+)/m.exec(fs.readFileSync(env, 'utf8'))?.[1])
if (!key) throw new Error('No GROQ_API_KEY found.')

const vite = await createServer({
  root: path.join(root, 'web'),
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
})
const D = await vite.ssrLoadModule('/src/lib/drafting.ts')
const T = await vite.ssrLoadModule('/src/lib/tree.ts')
const { waitTime } = await vite.ssrLoadModule('/src/lib/groq.ts')

// ---- asking -----------------------------------------------------------------------

const countFile = path.join(out, 'requests.txt')
const used = () => (fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0)
let nextAt = 0

async function ask(id, prompt, { effort = 'none', maxTokens = 2500 } = {}) {
  const file = path.join(out, `${id}.json`)
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).text
  for (;;) {
    await new Promise((r) => setTimeout(r, Math.max(0, nextAt - Date.now())))
    if (used() >= MAX_REQUESTS) throw new Error('Request budget reached.')
    fs.writeFileSync(countFile, String(used() + 1))
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.8,
        max_completion_tokens: maxTokens,
        reasoning_effort: effort,
      }),
    })
    const body = await res.json()
    if (res.ok) {
      const tokens = body.usage.completion_tokens
      nextAt = Date.now() + (tokens / TOKENS_PER_MINUTE) * 60_000 + 1500
      const text = body.choices[0].message.content ?? ''
      const finish = body.choices[0].finish_reason
      fs.writeFileSync(file, JSON.stringify({ id, effort, tokens, finish, prompt, text }, null, 1))
      console.log(`${id}: ${tokens} tokens, ${finish} (${used()} requests used)`)
      return text
    }
    const message = body.error?.message ?? ''
    const wait = waitTime(message) ?? 90_000
    console.log(`${id}: HTTP ${res.status} ${message.replace(/organization `[^`]*`/, '')}`)
    if (res.status !== 429 || wait > 120_000) throw new Error('Stopped.')
    nextAt = Date.now() + wait + 1000
  }
}

// ---- the sample labels, described as in data/support_bot/README.md ------------------

const NOTES = {
  'insignificant/greeting': 'openings such as hi, hello, good morning, namaste',
  'insignificant/thanks': 'gratitude in any form',
  'insignificant/acknowledgement': 'ok, got it, sure, yes/no replies, never mind',
  'insignificant/small_talk': 'chit-chat, questions about the bot, farewells, festival wishes',
  'significant/billing/double_charge': 'charged twice, or charged more than expected',
  'significant/billing/invoice': 'invoices, receipts, GST bills, billing history',
  'significant/billing/payment_failed':
    'declined, failed or pending payments, money deducted but no order',
  'significant/order/status': 'where is my order, tracking, delays, delivered but not received',
  'significant/order/cancel': 'cancelling an order before or during shipping',
  'significant/order/return':
    'returns, exchanges, replacements, damaged or wrong items, refunds for returned items',
  'significant/technical': 'app or website bugs, errors, crashes, slowness',
  'significant/account':
    'login, password, OTP for login, profile/email/phone changes, deleting the account',
  'significant/complaint':
    'general dissatisfaction, or asking for a human or manager, without a concrete issue',
}
const support = {
  ...T.blankProject(),
  ...JSON.parse(fs.readFileSync(path.join(root, 'data/support_bot/tree.json'), 'utf8')),
  examples: [],
  test_set: [],
  brief: {
    ...T.emptyBrief(),
    about: 'Answers customers of an online store in India: orders, returns, payments, account',
    audience: 'Shoppers, mostly on their phones',
    languages: 'English',
    notes: NOTES,
  },
}
const leaves = T.leafPaths(support)
const chunk = (list, n) =>
  Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n))
const save = (name, value) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 1))
const PER_LABEL = 20

async function train(id) {
  const replies = []
  for (const [i, part] of chunk(leaves, 3).entries())
    replies.push(await ask(`${id}-${i}`, D.trainingPrompt(support, part, PER_LABEL)))
  // The app also asks once more for labels that came back short.
  const { missing } = D.checkMore(support, 'examples', leaves, PER_LABEL, replies)
  for (const [i, part] of D.batches(missing).entries()) {
    const paths = part.map((l) => l.path)
    const more = Math.max(...part.map((l) => l.more))
    replies.push(await ask(`${id}-more${i}`, D.trainingPrompt(support, paths, more)))
  }
  const draft = D.checkMore(support, 'examples', leaves, PER_LABEL, replies)
  console.log(`${id}: kept ${draft.added.length}.`, draft.notes.join(' '))
  save(`train-${id}.out.json`, draft.project)
}

// ---- can a second look find messages under the wrong label? --------------------------

async function filing() {
  const rows = fs
    .readFileSync(path.join(root, 'data/support_bot/test.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  const result = []
  // Interleaved, because the file is sorted by label and the order would give it away.
  const mixed = rows.map((r, i) => [(i * 73) % rows.length, r]).sort((a, b) => a[0] - b[0])
  for (const [i, part] of chunk(
    mixed.map((m) => m[1]),
    93,
  ).entries()) {
    const texts = part.map((r) => r.text)
    const filed = D.readFiling(
      support,
      texts,
      await ask(`filing-${i}`, D.filingPrompt(support, texts)),
    )
    part.forEach((r) => result.push({ ...r, gold: T.nodeId(r.path), filed: filed[r.text] }))
  }
  save('filing.out.json', result)
}

/** Files a training draft again, to see if dropping the disagreements helps. */
async function refile(id) {
  const { examples } = JSON.parse(fs.readFileSync(path.join(out, `train-${id}.out.json`), 'utf8'))
  const mixed = examples
    .map((e, i) => [(i * 101) % examples.length, e])
    .sort((a, b) => a[0] - b[0])
    .map((m) => m[1])
  const kept = []
  const dropped = []
  for (const [i, part] of chunk(mixed, 95).entries()) {
    const texts = part.map((e) => e.text)
    const reply = await ask(`refile-${id}-${i}`, D.filingPrompt(support, texts))
    const filed = D.readFiling(support, texts, reply)
    part.forEach((e) => {
      if (filed[e.text] === T.nodeId(e.path)) kept.push(e)
      else dropped.push({ text: e.text, written_for: T.nodeId(e.path), filed: filed[e.text] })
    })
  }
  save(`train-${id}_checked.out.json`, { ...support, examples: kept })
  save(`dropped-${id}.out.json`, dropped)
}

// ---- label designs for different bots, for a person to judge -------------------------

const BOTS = {
  dentist: 'Answers patients of a small dental clinic',
  college: 'Helps students of an engineering college with admissions, fees, exams and hostel',
  saas: 'Support bot for an app that small shops use to make invoices and track stock',
}

async function labels() {
  for (const [bot, about] of Object.entries(BOTS)) {
    const brief = { ...T.emptyBrief(), about }
    const details = D.readQuestions(await ask(`labels-${bot}-questions`, D.questionsPrompt(brief)))
    const reply = await ask(`labels-${bot}-short`, D.labelsPrompt({ ...brief, details }))
    const { name, labels: found } = D.readReply(reply)
    fs.writeFileSync(path.join(out, `labels-${bot}.txt`), D.planText(name, D.tidyLabels(found)))
  }
}

const steps = {
  labels,
  train1: () => train('old1'),
  train2: () => train('old2'),
  filing,
  refile: () => refile('old1'),
}
try {
  for (const name of only.length ? only : Object.keys(steps)) await steps[name]()
} finally {
  await vite.close()
}
