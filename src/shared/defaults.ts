import type { Prefs } from './ipc'

/** Shared by fresh profiles, older profiles missing the fields, and the UI before settings load. */
export const defaultLangPrefs = { primaryLang: 'zh', secondaryLang: 'off' } as const

/**
 * Default preferences. The renderer and the main process both read this, so "reset" and a fresh
 * config agree. Type-only import from ipc keeps the zod schemas out of the renderer bundle.
 */
export const defaultPrefs: Prefs = {
  theme: 'light',
  font: 13,
  left: 230,
  middle: 350,
  historyLayout: 'bottom',
  historySplit: 45,
  accent: 'mist',
  accentColor: '#4f7a68',
  density: 'comfortable',
  wrap: true,
  split: false,
  autoFetch: 0,
  fetchScope: 'current',
  pullMode: 'ff',
  prune: false,
  notify: true,
  material: 'solid',
  edgeLight: true,
  ambient: true,
  closeAction: 'ask',
  ...defaultLangPrefs,
  undoKeep: 50,
  undoDays: 30,
  commitLint: false,
  mcp: false,
  mcpWrite: false,
}
