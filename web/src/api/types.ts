// Mirrors core/semclf/schema.py and api/app/schemas.py.

export type MethodName = 'centroid' | 'knn' | 'logreg'
export type ConfidenceMode = 'prob' | 'margin'
export type Path = string[]

export interface EmbedderConfig {
  kind: 'local' | 'openai' | 'hashing'
  model: string
}

export interface NodeConfig {
  path: Path
  labels: string[]
  method: MethodName
  threshold: number
  confidence: ConfidenceMode
  params: Record<string, unknown>
}

export interface Example {
  text: string
  path: Path
  tags: string[]
}

/** What the bot is for. Only used to write AI prompts; the server ignores it. */
export interface Brief {
  about: string
  audience: string
  languages: string
  /** What the description left open, asked by the AI and answered by the user. */
  details: { question: string; answer: string }[]
  /** Real messages the user pasted, one per line. */
  samples: string
  /** What belongs under each label, by label path. */
  notes: Record<string, string>
}

export interface Project {
  name: string
  embedder: EmbedderConfig
  nodes: NodeConfig[]
  examples: Example[]
  test_set: Example[]
  brief?: Brief
}

export interface Health {
  status: string
  version: string
  embed_model: string
  models_cached: number
}

export interface EmbedderInfo extends EmbedderConfig {
  description: string
  needs_key: boolean
}

export interface TrainResponse {
  model_id: string
  cached: boolean
  train_ms: number
}

export interface Neighbor {
  text: string
  label: string
  similarity: number
}

export interface Step {
  node_id: string
  label: string
  confidence: number
  threshold: number
  scores: Record<string, number>
  escalated: boolean
  neighbors: Neighbor[]
}

export interface Prediction {
  text: string
  path: Path
  escalated: boolean
  escalated_at: string | null
  trace: Step[]
  latency_ms: number
}

export interface TuneResponse {
  threshold: number
  target_accuracy: number
  reached_target: boolean
  validation_size: number
  validation: { coverage: number; accuracy_on_handled: number | null }
}

export type TestSource = 'request' | 'project' | 'split'
export type Status = 'correct' | 'wrong' | 'escalated'

export interface NodeReport {
  node_id: string
  labels: string[]
  support: number
  accuracy: number
  macro_f1: number
  per_label: Record<string, { precision: number; recall: number; f1: number; support: number }>
  /** Rows are true labels, columns predicted labels, both in `labels` order. */
  confusion: number[][]
  threshold: number
  escalation_rate: number
  accuracy_on_handled: number | null
}

export interface EndToEnd {
  n: number
  correct: number
  wrong: number
  escalated: number
  path_accuracy: number
  coverage: number
  escalation_rate: number
  accuracy_on_handled: number | null
  escalated_would_be_correct: number
  escalated_would_be_wrong: number
  escalations_by_node: Record<string, number>
  errors_by_node: Record<string, number>
}

export interface TagStats {
  n: number
  correct: number
  wrong: number
  escalated: number
}

export interface EvalItem {
  text: string
  tags: string[]
  gold: Path
  predicted: Path
  best_guess: Path
  status: Status
  escalated_at: string | null
  first_wrong_node: string | null
}

export interface EvalReport {
  n: number
  end_to_end: EndToEnd
  per_node: Record<string, NodeReport>
  by_tag: Record<string, TagStats>
  items: EvalItem[]
  latency: { n: number; mean_ms: number; p50_ms: number; p95_ms: number } | null
}

export interface EvaluateResponse {
  model_id: string
  test_source: TestSource
  report: EvalReport
}

export interface SweepPoint {
  threshold: number
  coverage: number
  accuracy_on_handled: number | null
}
