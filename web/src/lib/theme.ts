import { useSyncExternalStore } from 'react'

/** Also read by the script in index.html, which sets the theme before the first paint. */
const KEY = 'semclf-theme'
type Theme = 'light' | 'dark'

const system = window.matchMedia('(prefers-color-scheme: dark)')
const saved = (): Theme | null => {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}
const listeners = new Set<() => void>()
const current = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
const apply = (theme: Theme) => {
  document.documentElement.dataset.theme = theme
  listeners.forEach((l) => l())
}

// Follow the system until the person picks a theme, and other tabs after that.
const refresh = () => apply(saved() ?? (system.matches ? 'dark' : 'light'))
system.addEventListener('change', refresh)
window.addEventListener('storage', (e) => e.key === KEY && refresh())

export function toggleTheme() {
  const next = current() === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // Private windows may refuse storage. The theme still changes for this visit.
  }
  apply(next)
}

export const useTheme = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, current)
