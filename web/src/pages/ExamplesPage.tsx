import { useState, type ChangeEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Path } from '../api/types'
import { LeafSelect } from '../components/ui'
import { formatOf, importExamples, type ImportFormat, type ImportResult } from '../lib/importing'
import { countExamples, leafPaths, MIN_EXAMPLES, nodeId, pretty, prettyPath } from '../lib/tree'
import { useStore } from '../store/project'

const PAGE = 100
type Target = 'examples' | 'test_set'

export function ExamplesPage() {
  const project = useStore((s) => s.project)!
  const edit = useStore((s) => s.edit)
  const [params, setParams] = useSearchParams()
  const [target, setTarget] = useState<Target>('examples')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)

  const leaves = leafPaths(project)
  const active = leaves.find((l) => nodeId(l) === params.get('label')) ?? null
  const list = project[target]
  const counts = countExamples(list)
  const q = query.trim().toLowerCase()
  const shown = list
    .map((example, index) => ({ example, index }))
    .filter(
      ({ example }) =>
        (!active || nodeId(example.path) === nodeId(active)) &&
        (!q || example.text.toLowerCase().includes(q)),
    )

  const pick = (leaf: Path | null) => {
    setParams(leaf ? { label: nodeId(leaf) } : {}, { replace: true })
    setLimit(PAGE)
  }
  const refile = (index: number, path: Path) =>
    edit('Move message', (p) => ({
      ...p,
      [target]: p[target].map((e, i) => (i === index ? { ...e, path } : e)),
    }))
  const remove = (index: number) =>
    edit('Delete message', (p) => ({ ...p, [target]: p[target].filter((_, i) => i !== index) }))

  const item = (leaf: Path | null) => {
    const count = leaf ? (counts.get(nodeId(leaf)) ?? 0) : list.length
    const on = leaf ? active && nodeId(active) === nodeId(leaf) : !active
    const few = target === 'examples' && leaf && count < MIN_EXAMPLES
    return (
      <li key={leaf ? nodeId(leaf) : 'all'}>
        <button
          type="button"
          aria-pressed={!!on}
          onClick={() => pick(leaf)}
          className={`flex w-full items-baseline justify-between gap-3 rounded px-3 py-1.5 text-left hover:bg-white ${on ? 'bg-sign! font-medium' : ''}`}
        >
          <span>
            {leaf ? pretty(leaf[leaf.length - 1]) : 'All messages'}
            {leaf && leaf.length > 1 && (
              <span className={`block text-sm ${on ? '' : 'text-quiet'}`}>
                {prettyPath(leaf.slice(0, -1))}
              </span>
            )}
          </span>
          <span className={`tabular-nums ${few ? 'font-semibold text-exit' : ''}`}>
            {count}
            {few && ' (few)'}
          </span>
        </button>
      </li>
    )
  }

  return (
    <div className="grid gap-5 md:grid-cols-[17rem_minmax(0,1fr)]">
      <nav aria-label="Labels">
        <fieldset className="mb-3 flex gap-4 px-3">
          <legend className="sr-only">Which messages</legend>
          {(['examples', 'test_set'] as const).map((t) => (
            <label key={t} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="target"
                checked={target === t}
                onChange={() => {
                  setTarget(t)
                  setLimit(PAGE)
                }}
              />
              {t === 'examples' ? 'Training' : 'Test'}
            </label>
          ))}
        </fieldset>
        <ul className="max-h-64 overflow-y-auto md:max-h-none">
          {item(null)}
          {leaves.map(item)}
        </ul>
      </nav>

      <div className="min-w-0 space-y-5">
        <AddMessages
          key={`${target}:${active ? nodeId(active) : ''}`}
          target={target}
          active={active}
          leaves={leaves}
        />
        <section className="sheet">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="sign">{active ? prettyPath(active) : 'All messages'}</h2>
            <input
              type="search"
              aria-label="Search messages"
              placeholder="Search messages"
              className="field max-w-60"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setLimit(PAGE)
              }}
            />
          </div>
          {shown.length === 0 && (
            <p className="text-quiet">
              {q ? 'No message matches this search.' : 'No messages yet. Add some above.'}
            </p>
          )}
          <ul className="divide-y divide-line">
            {shown.slice(0, limit).map(({ example, index }) => (
              <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className="min-w-48 flex-1 break-words">
                  {example.text}
                  {example.tags.length > 0 && (
                    <span className="ml-2 text-sm text-quiet">{example.tags.join(', ')}</span>
                  )}
                </span>
                <LeafSelect
                  className="w-56! border-transparent! text-quiet hover:border-line!"
                  label={`Label for “${example.text}”`}
                  leaves={leaves}
                  value={example.path}
                  onChange={(path) => refile(index, path)}
                />
                <button
                  type="button"
                  className="btn btn-quiet"
                  aria-label={`Delete “${example.text}”`}
                  onClick={() => remove(index)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
          {shown.length > limit && (
            <button type="button" className="btn mt-3" onClick={() => setLimit(limit + PAGE)}>
              Show more ({shown.length - limit} left)
            </button>
          )}
        </section>
      </div>
    </div>
  )
}

function AddMessages({
  target,
  active,
  leaves,
}: {
  target: Target
  active: Path | null
  leaves: Path[]
}) {
  const edit = useStore((s) => s.edit)
  const [text, setText] = useState('')
  const [leaf, setLeaf] = useState<Path | null>(active)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const kind = target === 'examples' ? 'training' : 'test'

  const add = (input: string, format: ImportFormat) => {
    const r = importExamples(useStore.getState().project!, target, input, format, leaf)
    if (r.added.length)
      edit(`Add ${r.added.length} messages`, (p) => ({
        ...p,
        [target]: [...p[target], ...r.added],
      }))
    setResult(r)
    return r
  }
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setFileError(null)
    try {
      add(await file.text(), formatOf(file.name))
    } catch {
      setFileError(`Couldn’t read ${file.name}.`)
    }
  }

  return (
    <section className="sheet space-y-3">
      <h2 className="sign">Add {kind} messages</h2>
      <textarea
        aria-label="Messages, one per line"
        className="field"
        rows={3}
        placeholder={'One message per line'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <LeafSelect
          className="w-64!"
          label="Label for new messages"
          leaves={leaves}
          value={leaf}
          onChange={setLeaf}
        />
        <button
          type="button"
          className="btn btn-main"
          disabled={!text.trim() || !leaf}
          onClick={() => {
            if (!add(text, 'text').errors.length) setText('')
          }}
        >
          Add messages
        </button>
        <label className="btn cursor-pointer focus-within:outline-3 focus-within:outline-offset-2">
          Import a file
          <input
            type="file"
            className="sr-only"
            accept=".csv,.jsonl,.ndjson,.txt"
            onChange={onFile}
          />
        </label>
      </div>
      <p className="text-sm text-quiet">
        Files can be CSV with text and path columns (path like significant/billing/invoice), JSONL,
        or plain text. Rows without a path get the label chosen above.
      </p>
      {fileError && (
        <p role="alert" className="text-exit">
          {fileError}
        </p>
      )}
      {result && (
        <div role="status">
          <p className="font-medium">
            Added {result.added.length}.
            {result.duplicates > 0 && ` Skipped ${result.duplicates} already here.`}
            {result.leaked > 0 &&
              ` Skipped ${result.leaked} already used for ${kind === 'test' ? 'training' : 'testing'}, which would make test scores look better than they are.`}
          </p>
          {result.errors.length > 0 && (
            <ul className="mt-1 text-exit">
              {result.errors.slice(0, 6).map((e) => (
                <li key={e}>{e}</li>
              ))}
              {result.errors.length > 6 && <li>and {result.errors.length - 6} more lines</li>}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
