import { createContext } from 'react'
import type { Prefs } from '@shared/ipc'

/** App-wide services for deep components: saved preferences and small shell actions. */
export type UiApi = {
  prefs: Prefs
  save: (prefs: Partial<Prefs>) => void
  /** Resolves to false when the text did not reach the clipboard. */
  copy: (text: string) => Promise<boolean>
  /** Selects a working-tree file in Explorer. */
  reveal: (path: string) => void
  /** Opens a working-tree file in the external editor. */
  edit: (path: string) => void
  /** Opens the AI settings, for a request that has no model to go to yet. */
  setUpAi: () => void
}
export const Ui = createContext<UiApi | null>(null)
