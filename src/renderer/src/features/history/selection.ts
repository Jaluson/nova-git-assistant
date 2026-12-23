// Owner: R1. Multi-selection of commits in the history list.
import { useCallback, useEffect, useMemo, useState } from 'react'

/** Which commits are picked: `focus` is the one the detail shows; `picked` the multi-selection (may be empty). */
export type Selection = { focus: string; anchor: string; picked: string[] }
export type SelectionApi = {
  selection: Selection
  /** A click on a row: plain focuses it alone; `ctrl` toggles it; `shift` picks the run from the anchor. */
  click: (hash: string, mods?: { ctrl?: boolean; shift?: boolean }) => void
  /** Toggles one commit's pick without moving the focus (the `x` key). */
  toggle: (hash: string) => void
  clear: () => void
  /** The picked commits in list order, or the focused one alone when nothing is picked. */
  current: string[]
}

/** The state behind the picks. `picked` is in click order here; the hook hands it out in list order. */
export type PickState = { anchor: string; picked: string[] }
export const noPicks: PickState = { anchor: '', picked: [] }

/** Picks after a click on `hash`. `order` is the list, newest first; `focus` the commit the detail shows. */
export function clickPicks(
  prev: PickState,
  order: readonly string[],
  hash: string,
  mods: { ctrl?: boolean; shift?: boolean },
  focus: string,
): PickState {
  if (mods.shift) {
    // Without an anchor the run starts at the focused commit, as in a file manager.
    const from = prev.anchor && order.includes(prev.anchor) ? prev.anchor : focus
    const a = order.indexOf(from)
    const b = order.indexOf(hash)
    if (a >= 0 && b >= 0) return { anchor: from, picked: order.slice(Math.min(a, b), Math.max(a, b) + 1) }
  }
  if (mods.ctrl) {
    const base = prev.picked.length ? prev.picked : focus && order.includes(focus) ? [focus] : []
    return { anchor: hash, picked: base.includes(hash) ? base.filter((h) => h !== hash) : [...base, hash] }
  }
  return { anchor: hash, picked: [] }
}

/** Picks after `x` on `hash`: it only flips that commit, whatever the focus is. */
export function togglePick(prev: PickState, hash: string): PickState {
  const picked = prev.picked.includes(hash) ? prev.picked.filter((h) => h !== hash) : [...prev.picked, hash]
  return { anchor: hash, picked }
}

/** Drops picks (and the anchor) of commits that are no longer listed; the same object when nothing goes. */
export function prunePicks(prev: PickState, listed: ReadonlySet<string>): PickState {
  const keep = prev.picked.filter((h) => listed.has(h))
  const anchor = prev.anchor && !listed.has(prev.anchor) ? '' : prev.anchor
  if (keep.length === prev.picked.length && anchor === prev.anchor) return prev
  return { anchor, picked: keep }
}

/** The picks in list order. */
export function inListOrder(order: readonly string[], picked: readonly string[]): string[] {
  const set = new Set(picked)
  return order.filter((h) => set.has(h))
}

/** What actions apply to: the picks, or the focused commit alone when nothing is picked. */
export const currentOf = (picked: readonly string[], focus: string): string[] =>
  picked.length ? [...picked] : focus ? [focus] : []

/** Selection over `order` (the loaded commits' hashes, newest first). Picks of commits no longer listed are dropped. */
export function useSelection(order: readonly string[], focus: string, setFocus: (hash: string) => void): SelectionApi {
  const [state, setState] = useState<PickState>(noPicks)
  const listed = useMemo(() => new Set(order), [order])
  // A refresh, a filter or another repository replaces the list: picks of commits it lacks are forgotten for good.
  useEffect(() => setState((prev) => prunePicks(prev, listed)), [listed])
  const picked = useMemo(() => inListOrder(order, state.picked), [order, state.picked])
  const click = useCallback(
    (hash: string, mods: { ctrl?: boolean; shift?: boolean } = {}) => {
      setFocus(hash)
      setState((prev) => clickPicks(prev, order, hash, mods, focus))
    },
    [order, focus, setFocus],
  )
  const toggle = useCallback((hash: string) => setState((prev) => togglePick(prev, hash)), [])
  const clear = useCallback(() => setState(noPicks), [])
  return {
    selection: { focus, anchor: state.anchor, picked },
    click,
    toggle,
    clear,
    current: currentOf(picked, focus),
  }
}
