import { useLayoutEffect, type RefObject } from 'react'
import { MOTION, duration } from './motion'

/** Last layout position of each child, keyed by the element itself so removed rows drop out on their own. */
const last = new WeakMap<Element, { top: number; left: number }>()
/** The move currently playing on each element, cancelled when the element moves again. */
const playing = new WeakMap<Element, Animation>()

/**
 * FLIP for the direct children of `box`: after a render that moves them (an item added, removed
 * or reordered), each child slides from where it was to where it is now. Runs in the layout phase,
 * before paint, so nothing visibly jumps. Lists longer than `limit` skip the motion but keep the
 * positions current, so a later short list still animates from the right place.
 *
 * Positions come from offsetTop/offsetLeft, which ignore transforms: an animation already in
 * flight does not corrupt the measurement. The list box must be the offset parent of its children
 * (positioned, or the children's common ancestor), which is the case for the users of this hook.
 */
export function useFlip(box: RefObject<HTMLElement | null>, limit = 200) {
  useLayoutEffect(() => {
    const root = box.current
    // Hidden (display: none, or a closed popover) reports every offset as 0: skip it, or the rows
    // would slide in from the wrong place when the list opens.
    if (!root || !root.getClientRects().length) return
    const items = [...root.children] as HTMLElement[]
    const ms = duration(MOTION.base)
    const animate = ms > 0 && items.length <= limit
    for (const el of items) {
      const top = el.offsetTop
      const left = el.offsetLeft
      const prev = last.get(el)
      last.set(el, { top, left })
      if (!animate || !prev) continue
      const dx = prev.left - left
      const dy = prev.top - top
      if (!dx && !dy) continue
      playing.get(el)?.cancel()
      const move = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], {
        duration: ms,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      })
      playing.set(el, move)
      move.onfinish = () => {
        if (playing.get(el) === move) playing.delete(el)
      }
    }
  })
}
