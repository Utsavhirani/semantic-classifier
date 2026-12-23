export const percent = (x: number | null | undefined, digits = 1) =>
  x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(digits).replace(/\.0+$/, '')}%`

export const money = (x: number) =>
  `$${x >= 100 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2)}`

export const fileName = (name: string) => name.replace(/[^\w.-]+/g, '_') || 'classifier'

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
