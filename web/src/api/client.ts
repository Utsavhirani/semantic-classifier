import type {
  EmbedderInfo,
  Health,
  Prediction,
  Project,
  TrainResponse,
  TuneResponse,
} from './types'

export class ApiError extends Error {
  status: number
  problems: string[]

  constructor(status: number, message: string, problems: string[] = []) {
    super(message)
    this.status = status
    this.problems = problems
  }
}

/** The API sends {message, problems}; FastAPI's own validation sends a list. */
export function parseError(status: number, body: unknown): ApiError {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (Array.isArray(detail)) {
    const problems = detail.map((d: { msg?: string }) => d.msg ?? JSON.stringify(d))
    return new ApiError(status, 'The server rejected this project', problems)
  }
  if (detail && typeof detail === 'object') {
    const d = detail as { message?: string; problems?: string[] }
    return new ApiError(status, d.message ?? `HTTP ${status}`, d.problems ?? [])
  }
  // The dev proxy answers 500 with an empty body when nothing listens on the API port.
  if (status >= 500) return new ApiError(status, 'The API server is not responding')
  return new ApiError(status, typeof detail === 'string' ? detail : `HTTP ${status}`)
}

async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError(0, 'The API server is not responding')
  }
  if (!res.ok) throw parseError(res.status, await res.json().catch(() => null))
  return res.json() as Promise<T>
}

/** Predicting and training never read the test set, so it is not sent. */
const forTraining = (project: Project) => ({ ...project, test_set: [] })

export const api = {
  health: (signal?: AbortSignal) => request<Health>('/health', undefined, signal),
  embedders: () => request<EmbedderInfo[]>('/embedders'),
  sampleProject: () => request<Project>('/sample-project'),
  train: (project: Project) => request<TrainResponse>('/train', { project: forTraining(project) }),
  predict: (project: Project, text: string, signal?: AbortSignal) =>
    request<{ model_id: string; prediction: Prediction }>(
      '/predict',
      { project: forTraining(project), text, neighbors: 3 },
      signal,
    ),
  tune: (project: Project, node: string, target_accuracy: number) =>
    request<TuneResponse>('/tune', { project: forTraining(project), node, target_accuracy }),
}
