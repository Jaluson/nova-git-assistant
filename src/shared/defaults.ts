import type { Prefs } from './ipc'

/**
 * Default preferences. The renderer and the main process both read this, so "reset" and a fresh
 * config agree. Type-only import from ipc keeps the zod schemas out of the renderer bundle.
 */
export const defaultPrefs: Prefs = {
  theme: 'system',
  font: 13,
  left: 230,
  middle: 350,
  accent: 'violet',
  accentColor: '#6d5dfc',
  density: 'comfortable',
  wrap: false,
  split: false,
  autoFetch: 0,
  fetchScope: 'current',
  pullMode: 'ff',
  prune: false,
  notify: true,
  mica: true,
  primaryLang: 'zh',
  secondaryLang: 'en',
  undoKeep: 50,
  undoDays: 30,
  commitLint: false,
}
