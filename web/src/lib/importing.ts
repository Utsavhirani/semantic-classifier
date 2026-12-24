// Turn pasted text or a CSV/JSONL file into examples, reporting everything skipped.

import type { Example, Path, Project } from '../api/types'
import { SimilarIndex } from './similar'
import { leafPaths, nodeId } from './tree'

export const MAX_TEXT = 1000

export interface ImportResult {
  added: Example[]
  duplicates: number
  /** Same or nearly the same as one in the other list, which would make test scores dishonest. */
  leaked: number
  errors: string[]
}

export type Row = { line: number; text: string; path: Path | null; tags?: string[]; error?: string }

/** RFC 4180 CSV: quoted fields may hold commas, line breaks and doubled quotes. */
export function parseCsv(input: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let start = 1
  const endRow = () => {
    cells.push(cell)
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells })
    cells = []
    cell = ''
  }
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\n') line++
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (ch === '"' && !cell) quoted = true
    else if (ch === ',') {
      cells.push(cell)
      cell = ''
    } else if (ch === '\n') {
      endRow()
      start = line
    } else cell += ch
  }
  endRow()
  return rows
}

const toPath = (raw: string): Path =>
  raw
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)

function csvRows(input: string): Row[] {
  const rows = parseCsv(input)
  const head = rows[0]?.cells.map((c) => c.trim().toLowerCase()) ?? []
  const hasHeader = head.includes('text')
  const textAt = hasHeader ? head.indexOf('text') : 0
  const pathAt = hasHeader ? head.findIndex((h) => h === 'path' || h === 'label') : 1
  return rows.slice(hasHeader ? 1 : 0).map(({ line, cells }) => ({
    line,
    text: cells[textAt] ?? '',
    path: pathAt >= 0 && cells[pathAt]?.trim() ? toPath(cells[pathAt]) : null,
  }))
}

function jsonlRows(input: string): Row[] {
  const rows: Row[] = []
  input.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return
    const line = i + 1
    try {
      const o = JSON.parse(raw)
      const path =
        typeof o.path === 'string'
          ? toPath(o.path)
          : Array.isArray(o.path) && o.path.every((p: unknown) => typeof p === 'string')
            ? (o.path as Path)
            : null
      const tags = Array.isArray(o.tags)
        ? o.tags.filter((t: unknown): t is string => typeof t === 'string')
        : []
      rows.push({ line, text: typeof o.text === 'string' ? o.text : '', path, tags })
    } catch {
      rows.push({ line, text: '', path: null, error: 'not valid JSON' })
    }
  })
  return rows
}

const textRows = (input: string): Row[] =>
  input
    .split(/\r?\n/)
    .map((text, i) => ({ line: i + 1, text, path: null }))
    .filter((r) => r.text.trim())

export type ImportFormat = 'text' | 'csv' | 'jsonl'

export function formatOf(filename: string): ImportFormat {
  if (/\.csv$/i.test(filename)) return 'csv'
  if (/\.(jsonl|ndjson)$/i.test(filename)) return 'jsonl'
  return 'text'
}

const normal = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')

/** `fallback` is the label for rows that don't name one. */
export function importExamples(
  project: Project,
  target: 'examples' | 'test_set',
  input: string,
  format: ImportFormat,
  fallback: Path | null,
): ImportResult {
  return checkRows(
    project,
    target,
    { text: textRows, csv: csvRows, jsonl: jsonlRows }[format](input),
    fallback,
  )
}

export function checkRows(
  project: Project,
  target: 'examples' | 'test_set',
  rows: Row[],
  fallback: Path | null,
): ImportResult {
  const leaves = new Set(leafPaths(project).map(nodeId))
  const own = new Set(project[target].map((e) => normal(e.text)))
  const other = new SimilarIndex(
    project[target === 'examples' ? 'test_set' : 'examples'].map((e) => e.text),
  )
  const result: ImportResult = { added: [], duplicates: 0, leaked: 0, errors: [] }
  for (const row of rows) {
    const text = row.text.trim()
    const path = row.path ?? fallback
    const fail = (why: string) => result.errors.push(`Line ${row.line}: ${why}`)
    if (row.error) fail(row.error)
    else if (!text) fail('no message text')
    else if (text.length > MAX_TEXT) fail(`longer than ${MAX_TEXT} characters`)
    else if (!path) fail('no label')
    else if (!leaves.has(nodeId(path))) fail(`unknown label “${nodeId(path)}”`)
    else if (own.has(normal(text))) result.duplicates++
    else if (other.has(text)) result.leaked++
    else {
      own.add(normal(text))
      result.added.push({ text, path, tags: row.tags ?? [] })
    }
  }
  return result
}
