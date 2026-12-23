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

export interface Project {
  name: string
  embedder: EmbedderConfig
  nodes: NodeConfig[]
  examples: Example[]
  test_set: Example[]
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
