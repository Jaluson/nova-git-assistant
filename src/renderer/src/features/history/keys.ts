// Owner: R1. Keyboard handling of the history panel: the shortcuts of scope 'history' (see shortcuts.ts).
import { type RefObject, useEffect, useRef } from 'react'
import { matches, type ShortcutId, shortcuts } from '@/lib/shortcuts'

/** The ids of the shortcuts that act only inside the history panel. */
export type HistoryKeyId = Extract<ShortcutId, `history${string}`>
export const historyKeyIds = (Object.keys(shortcuts) as ShortcutId[]).filter(
  (id): id is HistoryKeyId => (shortcuts[id] as { scope?: string }).scope === 'history',
)

/** Where text is typed, single keys must not fire (and Ctrl+Z is the field's own undo). */
function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, .select-list'))
}

/**
 * The keys that act on the view, not on a commit. Only these work in a block with rows of its own ([data-own-keys]):
 * any other would act there on the commit selected in the list.
 */
const viewKeys = new Set<HistoryKeyId>(['historySearch', 'historyHead', 'historyUndo', 'historyClear'])

export type HistoryKeysOptions = {
  /** Keys of the rows in the order they are listed (a commit's hash, or a fold's key), including rows not rendered. */
  rows: () => readonly string[]
  /** The row key to move on from when focus is not on a row (the selected commit). */
  current: () => string | undefined
  /** Brings a row into view (rendering it first if the list is windowed) and focuses it. */
  go: (key: string) => void
  /** `x` on a row. */
  toggle: (key: string) => void
  hasPicked: () => boolean
  clear: () => void
  /**
   * The other shortcuts (Space, C, R, F, D, I, B, H, /, Ctrl+Z, G, and Esc when nothing is picked). `key` is the row
   * the key was pressed on, if any. Without a handler those keys are left alone.
   */
  action?: (id: HistoryKeyId, key: string | undefined) => void
}

/**
 * Handles the history shortcuts while focus is inside `scope`. J/K and the arrow keys move between rows and stop at
 * the ends (a windowed list does not wrap to a row far away); the arrows only do so from a row, so they stay free
 * for other controls in the panel. Enter is left to the row button itself, which opens it like a click.
 */
export function useHistoryKeys(scope: RefObject<HTMLElement | null>, options: HistoryKeysOptions) {
  const latest = useRef(options)
  latest.current = options
  useEffect(() => {
    const box = scope.current
    if (!box) return
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]') || typing(e.target)) return
      const id = historyKeyIds.find((i) => shortcuts[i].keys.some((k) => matches(e, k)))
      if (!id || (!viewKeys.has(id) && (e.target as Element).closest('[data-own-keys]'))) return
      const o = latest.current
      const rowKey = (e.target as Element).closest<HTMLElement>('[data-nav]')?.dataset.nav
      const arrow = e.key.startsWith('Arrow')
      switch (id) {
        case 'historyNext':
        case 'historyPrev': {
          if (arrow && rowKey === undefined) return
          const rows = o.rows()
          if (!rows.length) return
          const at = rows.indexOf(rowKey ?? o.current() ?? '')
          const step = id === 'historyNext' ? 1 : -1
          const to = Math.min(Math.max(at < 0 ? 0 : at + step, 0), rows.length - 1)
          e.preventDefault()
          // Already there (the ends): nothing moves, and the global arrow handler does not wrap either.
          if (rows[to] !== rowKey) o.go(rows[to])
          return
        }
        case 'historyToggle':
          if (rowKey === undefined) return
          e.preventDefault()
          o.toggle(rowKey)
          return
        case 'historyClear':
          if (o.hasPicked()) {
            e.preventDefault()
            o.clear()
          } else o.action?.(id, rowKey)
          return
        case 'historyOpen':
          return
        case 'historyPeek':
          // Space on a row would click it; as a shortcut it peeks instead. Elsewhere it keeps its own meaning.
          if (rowKey === undefined || !o.action) return
          break
        default:
          if (!o.action) return
      }
      e.preventDefault()
      o.action?.(id, rowKey)
    }
    box.addEventListener('keydown', onKey)
    return () => box.removeEventListener('keydown', onKey)
  }, [scope])
}
