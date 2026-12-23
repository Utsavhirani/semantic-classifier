import { useCallback, useEffect, useRef, useState } from 'react'
import { toProblem, type Problem } from '../store/project'

/**
 * Load data for `key`, again whenever it changes. The previous data stays visible while
 * the next loads (`stale`), and answers that arrive late are dropped.
 */
export function useKeyed<T>(key: string, load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ key: string; data: T | null; error: Problem | null }>({
    key: '',
    data: null,
    error: null,
  })
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = await loader.current(abort.signal)
        if (!abort.signal.aborted) setState({ key, data, error: null })
      } catch (e) {
        if (!abort.signal.aborted) setState({ key, data: null, error: toProblem(e) })
      }
    }, 120)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [key, attempt])
  const retry = useCallback(() => {
    setState((s) => ({ ...s, key: '', error: null }))
    setAttempt((n) => n + 1)
  }, [])
  return { data: state.data, error: state.error, stale: state.key !== key, retry }
}
