import { create } from 'zustand'

interface Toast {
  id: number
  message: string
  undo?: () => void
}

interface State {
  toast: Toast | null
  show: (message: string, undo?: () => void) => void
  dismiss: () => void
}

let nextId = 1

export const useToast = create<State>()((set) => ({
  toast: null,
  show: (message, undo) => set({ toast: { id: nextId++, message, undo } }),
  dismiss: () => set({ toast: null }),
}))
