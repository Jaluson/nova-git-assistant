// Owner: R1. Multi-selection of commits in the history list.
import { useCallback, useMemo, useState } from 'react'

/** Which commits are picked: `focus` is the one the detail shows; `picked` the multi-selection (may be empty). */
export type Selection = { focus: string; anchor: string; picked: string[] }
export type SelectionApi = {
  selection: Selection
  /** A click on a row: plain focuses it alone; `ctrl` toggles it; `shift` picks the run from the anchor. */
  click: (hash: string, mods?: { ctrl?: boolean; shift?: boolean }) => void
  /** Toggles one commit (the `x` key). */
  toggle: (hash: string) => void
  clear: () => void
  /** The picked commits in list order, or the focused one alone when nothing is picked. */
  current: string[]
}

/** Selection over `order` (the loaded commits' hashes, newest first). Picks of commits no longer listed are dropped. */
export function useSelection(order: readonly string[], focus: string, setFocus: (hash: string) => void): SelectionApi {
  const [state, setState] = useState<{ anchor: string; picked: string[] }>({ anchor: '', picked: [] })
  const listed = useMemo(() => new Set(order), [order])
  const picked = useMemo(() => order.filter((h) => state.picked.includes(h) && listed.has(h)), [order, state.picked, listed])
  const click = useCallback(
    (hash: string, mods: { ctrl?: boolean; shift?: boolean } = {}) => {
      setFocus(hash)
      setState((prev) => {
        if (mods.shift && prev.anchor) {
          const a = order.indexOf(prev.anchor)
          const b = order.indexOf(hash)
          if (a >= 0 && b >= 0) return { anchor: prev.anchor, picked: order.slice(Math.min(a, b), Math.max(a, b) + 1) }
        }
        if (mods.ctrl) {
          const base = prev.picked.length ? prev.picked : focus ? [focus] : []
          return { anchor: hash, picked: base.includes(hash) ? base.filter((h) => h !== hash) : [...base, hash] }
        }
        return { anchor: hash, picked: [] }
      })
    },
    [order, focus, setFocus],
  )
  const toggle = useCallback((hash: string) => click(hash, { ctrl: true }), [click])
  const clear = useCallback(() => setState({ anchor: '', picked: [] }), [])
  return {
    selection: { focus, anchor: state.anchor, picked },
    click,
    toggle,
    clear,
    current: picked.length ? picked : focus ? [focus] : [],
  }
}
