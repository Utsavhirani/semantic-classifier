// Calls Groq straight from the browser, so the user's key never reaches our server.
//
// Limits measured on a free key in December 2026 for qwen/qwen3.8-27b: 100 requests a day,
// 10 a minute, 7,000 input and only 1,000 output tokens a minute. scripts/probe_groq.py
// measures them again.

export const DEFAULT_MODEL = 'qwen/qwen3.8-27b'
const URL = 'https://api.groq.com/openai/v1/chat/completions'
/** Longer waits mean a daily limit, which isn't worth sitting through. */
const MAX_WAIT_MS = 120_000
const MAX_TRIES = 8
/**
 * After a long answer, Groq expects the next one to be as long and refuses it as "too large"
 * for a few minutes, without saying how long.
 */
const UNKNOWN_WAIT_MS = 45_000

/** A failure with a message meant for the user. */
export class AiError extends Error {}

/** Groq says "Please try again in 1h2m3.5s". Browsers can't read its retry-after header. */
export function waitTime(message: string): number | null {
  const found = /try again in ((?:[\d.]+(?:ms|h|m|s))+)/i.exec(message)?.[1]
  if (!found) return null
  const unit = { h: 3_600_000, m: 60_000, s: 1000, ms: 1 }
  let total = 0
  for (const [, n, u] of found.matchAll(/([\d.]+)(ms|h|m|s)/g))
    total += Number(n) * unit[u as keyof typeof unit]
  return total
}

const roughly = (ms: number) =>
  ms >= 3_600_000 ? `${Math.ceil(ms / 3_600_000)} h` : `${Math.ceil(ms / 60_000)} min`

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
}

export interface AskOptions {
  key: string
  model: string
  /** Small models can get stuck repeating themselves. This ends the answer when they do. */
  maxTokens: number
  signal: AbortSignal
  /** Called with the time the next try starts, and with null when it does. */
  onWait: (until: number | null) => void
}

/** Sends one prompt, waiting out per-minute limits. Rejects with the abort reason if stopped. */
export async function ask(
  prompt: string,
  { key, model, maxTokens, signal, onWait }: AskOptions,
): Promise<string> {
  const pause = async (ms: number) => {
    onWait(Date.now() + ms)
    try {
      await sleep(ms, signal)
    } finally {
      onWait(null)
    }
  }
  let failures = 0
  for (let i = 0; i < MAX_TRIES; i++) {
    let res: Response | null = null
    try {
      res = await fetch(URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.8,
          max_completion_tokens: maxTokens,
          // Thinking counts as output, and output is the tightest limit.
          ...(model.startsWith('qwen/') && { reasoning_effort: 'none' }),
        }),
        signal,
      })
    } catch (e) {
      if (signal.aborted) throw e
    }
    const body = (await res?.json().catch(() => null)) as {
      choices?: { message?: { content?: string } }[]
      error?: { message?: string }
    } | null
    signal.throwIfAborted()
    if (res?.ok) {
      const text = (body?.choices?.[0]?.message?.content ?? '')
        .replace(/<think>[^]*?<\/think>/, '')
        .trim()
      if (text) return text
      throw new AiError('The AI sent an empty answer. Try again.')
    }
    const message = body?.error?.message ?? ''
    if (res?.status === 429) {
      const wait = waitTime(message) ?? UNKNOWN_WAIT_MS
      if (/per day/i.test(message) || wait > MAX_WAIT_MS)
        throw new AiError(
          `This key has reached Groq’s daily limit. Try again in about ${roughly(wait)}.`,
        )
      await pause(wait + 500)
    } else if (!res || res.status >= 500) {
      if (++failures > 2)
        throw new AiError(
          res
            ? 'Groq is having problems. Try again in a few minutes.'
            : 'Couldn’t reach Groq. Check your internet connection.',
        )
      await pause(2000 * failures)
    } else if (res.status === 401) throw new AiError('Groq didn’t accept this API key.')
    else if (res.status === 403) throw new AiError('This API key isn’t allowed to use this model.')
    else if (res.status === 404)
      throw new AiError(`Groq doesn’t offer the model “${model}” any more. Choose another one.`)
    else if (res.status === 413)
      throw new AiError(
        'This request is larger than your Groq plan allows. Use the prompt in your own AI chat instead.',
      )
    else throw new AiError(`Groq refused the request (error ${res.status}).`)
  }
  throw new AiError('Groq is still over its limit. Wait a few minutes and try again.')
}
