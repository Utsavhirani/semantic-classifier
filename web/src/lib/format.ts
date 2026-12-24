import type { Project } from '../api/types'

export const percent = (x: number | null | undefined, digits = 1) =>
  x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(digits).replace(/\.0+$/, '')}%`

export const money = (x: number) =>
  `$${x >= 100 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2)}`

export const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Browsers only offer randomUUID on localhost and https. */
export const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export const fileName = (name: string) => name.replace(/[^\w.-]+/g, '_') || 'classifier'

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const saveJson = (data: unknown, name: string) =>
  saveFile(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name)

export const downloadProject = (project: Project) =>
  saveJson(project, `${fileName(project.name)}.json`)

/** One file that “Open files” reads back. */
export const downloadAll = (projects: unknown[]) =>
  saveJson(
    { projects },
    `semantic-classifier-projects-${new Date().toISOString().slice(0, 10)}.json`,
  )
