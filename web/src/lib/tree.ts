// Pure operations on a project's tree. Each returns a new project and keeps nodes,
// examples and test messages consistent, so the server never sees an invalid path.

import type { Brief, Example, NodeConfig, Path, Project } from '../api/types'

export const ROOT_ID = 'root'
export const MIN_EXAMPLES = 10

export const nodeId = (path: Path) => (path.length ? path.join('/') : ROOT_ID)
export const samePath = (a: Path, b: Path) => a.length === b.length && startsWith(a, b)
export const startsWith = (path: Path, prefix: Path) =>
  path.length >= prefix.length && prefix.every((label, i) => path[i] === label)
export const pretty = (label: string) => label.replace(/_/g, ' ')
export const prettyPath = (path: Path) => path.map(pretty).join(' / ')

export const findNode = (project: Project, path: Path) =>
  project.nodes.find((n) => samePath(n.path, path))

export function leafPaths(project: Project): Path[] {
  const out: Path[] = []
  const walk = (prefix: Path) => {
    const node = findNode(project, prefix)
    if (!node) {
      if (prefix.length) out.push(prefix)
      return
    }
    node.labels.forEach((label) => walk([...prefix, label]))
  }
  walk([])
  return out
}

export function countExamples(examples: Example[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const ex of examples) {
    for (let i = 1; i <= ex.path.length; i++) {
      const id = nodeId(ex.path.slice(0, i))
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }
  return counts
}

/** Labels with no training examples. The server cannot train until this is empty. */
export function emptyLeaves(project: Project): Path[] {
  const counts = countExamples(project.examples)
  return leafPaths(project).filter((p) => !counts.get(nodeId(p)))
}

/** Changes whenever retraining would be needed. Thresholds and test messages don't count. */
export function trainingKey(project: Project): string {
  return JSON.stringify([
    project.embedder.kind,
    project.embedder.model,
    project.nodes.map((n) => [n.path, n.labels, n.method, n.confidence, n.params]),
    project.examples.map((e) => [e.text, e.path]),
  ])
}

export const cleanLabel = (raw: string) => raw.trim().toLowerCase().replace(/\s+/g, '_')

export function labelProblem(
  project: Project,
  parent: Path,
  raw: string,
  except?: string,
): string | null {
  const label = cleanLabel(raw)
  if (!label) return 'Enter a name.'
  if (label.includes('/')) return 'Names can’t contain “/”.'
  if (!parent.length && label === ROOT_ID) return '“root” is reserved.'
  if (label !== except && findNode(project, parent)?.labels.includes(label))
    return `“${pretty(label)}” already exists here.`
  return null
}

const mapExamples = (project: Project, fn: (list: Example[]) => Example[]) => ({
  examples: fn(project.examples),
  test_set: fn(project.test_set),
})

export function newNode(path: Path, labels: string[], threshold = 0.5): NodeConfig {
  return { path, labels, method: 'knn', threshold, confidence: 'prob', params: {} }
}

export function updateNode(project: Project, path: Path, patch: Partial<NodeConfig>): Project {
  return {
    ...project,
    nodes: project.nodes.map((n) => {
      if (!samePath(n.path, path)) return n
      // Parameters belong to one method, and the server rejects unknown ones.
      const reset = patch.method && patch.method !== n.method ? { params: {} } : {}
      return { ...n, ...reset, ...patch }
    }),
  }
}

export function addLabel(project: Project, parent: Path, label: string): Project {
  const node = findNode(project, parent)
  if (!node) return project
  return updateNode(project, parent, { labels: [...node.labels, label] })
}

export function renameLabel(project: Project, path: Path, to: string): Project {
  const parent = path.slice(0, -1)
  const from = path[path.length - 1]
  const at = path.length - 1
  const rename = (p: Path) =>
    startsWith(p, path) ? [...p.slice(0, at), to, ...p.slice(at + 1)] : p
  const { brief } = project
  return {
    ...project,
    ...(brief && {
      brief: {
        ...brief,
        notes: Object.fromEntries(
          Object.entries(brief.notes).map(([id, note]) => [nodeId(rename(id.split('/'))), note]),
        ),
      },
    }),
    nodes: project.nodes.map((n) => ({
      ...n,
      path: rename(n.path),
      labels: samePath(n.path, parent) ? n.labels.map((l) => (l === from ? to : l)) : n.labels,
    })),
    ...mapExamples(project, (list) => list.map((e) => ({ ...e, path: rename(e.path) }))),
  }
}

/** A block needs two labels, so the last two can't be removed one at a time. */
export function canRemoveLabel(project: Project, path: Path): boolean {
  return (findNode(project, path.slice(0, -1))?.labels.length ?? 0) > 2
}

export function removeLabel(project: Project, path: Path): Project {
  if (!canRemoveLabel(project, path)) return project
  const parent = path.slice(0, -1)
  const label = path[path.length - 1]
  return {
    ...project,
    nodes: project.nodes
      .filter((n) => !startsWith(n.path, path))
      .map((n) =>
        samePath(n.path, parent) ? { ...n, labels: n.labels.filter((l) => l !== label) } : n,
      ),
    ...mapExamples(project, (list) => list.filter((e) => !startsWith(e.path, path))),
  }
}

/** Turn a leaf into a block. Its existing messages are filed under the first subtype. */
export function splitLeaf(project: Project, path: Path, labels: string[]): Project {
  const inherited = findNode(project, path.slice(0, -1))?.threshold
  return {
    ...project,
    nodes: [...project.nodes, newNode(path, labels, inherited)],
    ...mapExamples(project, (list) =>
      list.map((e) => (samePath(e.path, path) ? { ...e, path: [...path, labels[0]] } : e)),
    ),
  }
}

/** Turn a block back into a leaf. Every message below it is kept. */
export function mergeBlock(project: Project, path: Path): Project {
  if (!path.length) return project
  return {
    ...project,
    nodes: project.nodes.filter((n) => !startsWith(n.path, path)),
    ...mapExamples(project, (list) =>
      list.map((e) => (startsWith(e.path, path) ? { ...e, path } : e)),
    ),
  }
}

export function blankProject(): Project {
  return {
    name: 'my-classifier',
    embedder: { kind: 'local', model: 'BAAI/bge-small-en-v1.5' },
    nodes: [newNode([], ['insignificant', 'significant'])],
    examples: [],
    test_set: [],
  }
}

/** Read a project file. Throws with a readable reason if it isn't a usable project. */
export function parseProject(text: string): Project {
  let raw: Partial<Project> | null
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('This file isn’t valid JSON.')
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes))
    throw new Error('This file isn’t a classifier project (it has no “nodes” list).')
  const strings = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'string')
  const nodes = raw.nodes.map((n, i): NodeConfig => {
    const path = n?.path ?? []
    if (!n || !strings(path) || !strings(n.labels) || n.labels.length < 2)
      throw new Error(`Block ${i + 1} needs a path and at least two labels.`)
    const method = n.method ?? 'centroid'
    const threshold = n.threshold ?? 0.5
    const confidence = n.confidence ?? 'prob'
    if (!['centroid', 'knn', 'logreg'].includes(method))
      throw new Error(`Block ${i + 1} uses an unknown method: ${String(method)}`)
    if (typeof threshold !== 'number' || !(threshold >= 0 && threshold <= 1))
      throw new Error(`Block ${i + 1} needs a threshold between 0 and 1.`)
    if (!['prob', 'margin'].includes(confidence))
      throw new Error(`Block ${i + 1} uses an unknown confidence: ${String(confidence)}`)
    return {
      path,
      labels: n.labels,
      method,
      threshold,
      confidence,
      params: n.params ?? {},
    }
  })
  if (!nodes.some((n) => !n.path.length)) throw new Error('The tree has no root block.')
  for (const n of nodes) {
    const parent = n.path.slice(0, -1)
    if (
      n.path.length &&
      !nodes.some((p) => samePath(p.path, parent) && p.labels.includes(n.path[n.path.length - 1]))
    )
      throw new Error(`Block “${nodeId(n.path)}” isn’t connected to the tree.`)
  }
  const project: Project = {
    name: typeof raw.name === 'string' ? raw.name : 'untitled',
    embedder:
      typeof raw.embedder?.kind === 'string' && typeof raw.embedder.model === 'string'
        ? { kind: raw.embedder.kind, model: raw.embedder.model }
        : blankProject().embedder,
    nodes,
    examples: [],
    test_set: [],
  }
  const leaves = new Set(leafPaths(project).map(nodeId))
  const read = (list: unknown, name: string) =>
    (Array.isArray(list) ? list : []).map((e: Partial<Example> | null, i): Example => {
      if (!e || typeof e.text !== 'string' || !e.text.trim() || !strings(e.path))
        throw new Error(`Message ${i + 1} in “${name}” needs text and a path.`)
      if (!leaves.has(nodeId(e.path)))
        throw new Error(`Message ${i + 1} in “${name}” uses an unknown label: ${nodeId(e.path)}`)
      return { text: e.text, path: e.path, tags: strings(e.tags) ? e.tags : [] }
    })
  project.examples = read(raw.examples, 'examples')
  project.test_set = read(raw.test_set, 'test_set')
  if (raw.brief && typeof raw.brief === 'object') project.brief = readBrief(raw.brief)
  return project
}

export const emptyBrief = (): Brief => ({
  about: '',
  audience: '',
  languages: '',
  details: [],
  samples: '',
  notes: {},
})

function readBrief(raw: Partial<Brief>): Brief {
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    about: text(raw.about),
    audience: text(raw.audience),
    languages: text(raw.languages),
    details: (Array.isArray(raw.details) ? raw.details : []).map((d) => ({
      question: text(d?.question),
      answer: text(d?.answer),
    })),
    samples: text(raw.samples),
    notes: Object.fromEntries(
      Object.entries(raw.notes ?? {}).filter(([, note]) => typeof note === 'string'),
    ),
  }
}

/** “Shop” becomes “Shop 2” when there is a Shop already. */
export function uniqueName(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name
  const base = name.replace(/ \d{1,2}$/, '')
  let n = 2
  while (taken.includes(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/** A project file, or a download of all projects. */
export function parseProjects(text: string): Project[] {
  let raw: { projects?: unknown } | null = null
  try {
    raw = JSON.parse(text)
  } catch {
    // parseProject explains it.
  }
  if (!Array.isArray(raw?.projects)) return [parseProject(text)]
  if (!raw.projects.length) throw new Error('This file has no projects in it.')
  return raw.projects.map((p) => parseProject(JSON.stringify(p)))
}
