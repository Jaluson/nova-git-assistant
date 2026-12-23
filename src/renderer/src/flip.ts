import { useLayoutEffect, type RefObject } from 'react'
import { EASE, EASE_IN, MOTION, duration } from './motion'

/** Last layout position of each child, keyed by the element itself so removed rows drop out on their own. */
const last = new WeakMap<Element, { top: number; left: number }>()
/** The move currently playing on each element, cancelled when the element moves again. */
const playing = new WeakMap<Element, Animation>()
/** Plays a move from an offset to rest, in place of the one the element is in. */
function slide(el: HTMLElement, dx: number, dy: number, ms: number) {
  playing.get(el)?.cancel()
  const move = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: ms, easing: EASE })
  playing.set(el, move)
  move.onfinish = () => {
    if (playing.get(el) === move) playing.delete(el)
  }
}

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
      slide(el, dx, dy, ms)
    }
  })
}

/* ------------------------------------------------------------------ across lists --- */

type Place = { key: string; el: HTMLElement; top: number; left: number; width: number; height: number }
/** Where the marked elements of a root were at the last look. */
const places = new WeakMap<HTMLElement, Place[]>()
/** More copies of leaving rows than this are too many to follow. */
const LEAVING_LIMIT = 40

/** Position in the scrolling content of `root` (which is positioned), not counting transforms. */
function offsetIn(root: HTMLElement, el: HTMLElement) {
  let top = 0
  let left = 0
  for (let at: Element | null = el; at instanceof HTMLElement && at !== root; at = at.offsetParent) {
    top += at.offsetTop
    left += at.offsetLeft
  }
  return { top, left }
}

/** The part of the last move an element still has ahead of it. */
function inFlight(el: HTMLElement) {
  if (!playing.has(el)) return { x: 0, y: 0 }
  const { m41: x, m42: y } = new DOMMatrixReadOnly(getComputedStyle(el).transform)
  return { x, y }
}

/**
 * One step of a FLIP over several lists: the elements of `root` marked `data-flip` slide from where they were, and an
 * element that left one list and appeared in another under the same key (a staged file) slides from its old place.
 * What appeared fades in, what is gone fades out where it was.
 */
export function flipAcross(root: HTMLElement, limit = 200) {
  const marked = root.querySelectorAll<HTMLElement>('[data-flip]')
  const ms = duration(MOTION.base)
  // Hidden, too long or without motion: nothing is measured, and what is remembered would be out of date next time.
  if (!ms || marked.length > limit || !root.getClientRects().length) {
    places.delete(root)
    return
  }
  const before = places.get(root)
  const all = [...marked].map(
    (el): Place => ({ key: el.dataset.flip!, el, ...offsetIn(root, el), width: el.offsetWidth, height: el.offsetHeight }),
  )
  places.set(root, all)
  if (!before) return
  const known = new Map(before.map((p) => [p.el, p]))
  const gone = new Map(before.filter((p) => !p.el.isConnected).map((p) => [p.key, p]))
  for (const p of all) {
    const own = known.get(p.el)
    const from = own ?? gone.get(p.key)
    if (!own) gone.delete(p.key)
    if (!from) {
      p.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: EASE })
      continue
    }
    const { x, y } = own ? inFlight(p.el) : { x: 0, y: 0 }
    const dx = from.left - p.left + x
    const dy = from.top - p.top + y
    // Still on its way to the same place: that animation simply goes on.
    if (from.left === p.left && from.top === p.top) continue
    slide(p.el, dx, dy, own ? ms : duration(MOTION.slow))
  }
  for (const p of [...gone.values()].slice(0, LEAVING_LIMIT)) {
    const ghost = p.el.cloneNode(true) as HTMLElement
    delete ghost.dataset.flip
    ghost.dataset.ghost = ''
    ghost.inert = true
    ghost.setAttribute('aria-hidden', 'true')
    Object.assign(ghost.style, { position: 'absolute', top: p.top + 'px', left: p.left + 'px', width: p.width + 'px', height: p.height + 'px' })
    root.append(ghost)
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration(MOTION.exit), easing: EASE_IN, fill: 'forwards' }).onfinish = () =>
      ghost.remove()
  }
}

/**
 * Ref of a `[data-flip-root]`. A root taken out of sight forgets where its rows were: what changes meanwhile is
 * simply there when it shows again, instead of moving into place on top of the switch.
 */
export const flipRoot = (root: HTMLElement | null) => () => {
  if (root) places.delete(root)
}

/** Roots measured in the present commit: several lists share one, and by the first effect all of them are in place. */
const measured = new WeakSet<HTMLElement>()
/** Runs `flipAcross` on the closest `[data-flip-root]` around `inside` after every render of the calling component. */
export function useFlipAcross(inside: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = inside.current?.closest<HTMLElement>('[data-flip-root]')
    if (!root || measured.has(root)) return
    measured.add(root)
    queueMicrotask(() => measured.delete(root))
    flipAcross(root)
  })
}
