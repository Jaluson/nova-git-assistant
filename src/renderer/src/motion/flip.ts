import { type RefObject, useLayoutEffect } from 'react'
import { ghostOf, playOut } from './ghost'
import { SPRING_EASE, type Slide, slideAll } from './spring'
import { duration, MOTION } from './timing'

/* ------------------------------------------------------------------ across lists --- */
type Place = { key: unknown; el: HTMLElement; top: number; left: number; width: number; height: number; cells?: number[] }
/** Where the marked elements of a root were at the last look. */
const places = new WeakMap<HTMLElement, Place[]>()
/** More copies of leaving rows than this are too many to follow. */
const LEAVING_LIMIT = 40

/** Position in the scrolling content of `root` (which is positioned; the page when left out), not counting transforms. */
export function offsetIn(el: HTMLElement, root?: Element) {
  let top = 0
  let left = 0
  for (let at: Element | null = el; at instanceof HTMLElement && at !== root; at = at.offsetParent) {
    top += at.offsetTop
    left += at.offsetLeft
  }
  return { top, left }
}

/**
 * One step of a FLIP: `items` of `root` slide from where they were, and one that left a place and appeared at another
 * under the same key (a staged file) slides from its old one. What appeared grows in, what is gone shrinks away where it
 * was.
 */
function flipItems(root: HTMLElement, items: HTMLElement[], keyOf: (el: HTMLElement) => unknown, limit: number, exits = true) {
  const ms = duration(MOTION.base)
  // Hidden, too long or without motion: nothing is measured, and what is remembered would be out of date next time.
  if (!ms || items.length > limit || !root.getClientRects().length) {
    places.delete(root)
    return
  }
  const before = places.get(root)
  const all = items.map(
    (el): Place => ({
      key: keyOf(el),
      el,
      ...offsetIn(el, root),
      width: el.offsetWidth,
      height: el.offsetHeight,
      // A table row taken out of its table loses its columns, so its copy is given them.
      cells: el instanceof HTMLTableRowElement ? [...el.cells].map((c) => c.offsetWidth) : undefined,
    }),
  )
  places.set(root, all)
  if (!before) return
  const known = new Map(before.map((p) => [p.el, p]))
  const gone = new Map(before.filter((p) => !p.el.isConnected).map((p) => [p.key, p]))
  // Something comes in: a copy still leaving must not be seen beside it (a search typed on past a row and back).
  if (all.some((p) => !known.has(p.el))) for (const old of root.querySelectorAll(':scope > [data-ghost]')) old.remove()
  const moves: Slide[] = []
  for (const p of all) {
    const own = known.get(p.el)
    const from = own ?? gone.get(p.key)
    if (!own) gone.delete(p.key)
    if (!from) {
      // One that brings itself in (a notice) is left to it.
      if (!p.el.getAnimations().length)
        p.el.animate([{ opacity: 0, scale: '0.9' }, { opacity: 1, scale: '1' }], { duration: MOTION.spring, easing: SPRING_EASE })
      continue
    }
    // Still on its way to the same place: that animation simply goes on.
    if (from.left === p.left && from.top === p.top) continue
    moves.push([p.el, from.left - p.left, from.top - p.top])
  }
  slideAll(moves)
  // A copy is placed against the list, so only a positioned one can hold it.
  if (!exits || !gone.size || getComputedStyle(root).position === 'static') return
  // One that has already played itself out needs no second exit.
  for (const p of [...gone.values()].filter((g) => !('leaving' in g.el.dataset)).slice(0, LEAVING_LIMIT)) {
    const ghost = ghostOf(p.el)
    Object.assign(ghost.style, { position: 'absolute', top: p.top + 'px', left: p.left + 'px', width: p.width + 'px', height: p.height + 'px', margin: '0', pointerEvents: 'none' })
    if (p.cells) {
      ghost.style.display = 'flex'
      p.cells.forEach((width, i) => Object.assign((ghost.children[i] as HTMLElement).style, { flex: 'none', width: width + 'px' }))
    }
    root.append(ghost)
    playOut(ghost, [{ opacity: 1, scale: '1' }, { opacity: 0, scale: '0.9' }], duration(MOTION.exit))
  }
}

/** The elements of `root` marked `data-flip`, which may move between the lists in it. */
export function flipAcross(root: HTMLElement, limit = 200) {
  flipItems(root, [...root.querySelectorAll<HTMLElement>('[data-flip]')], (el) => el.dataset.flip, limit)
}

/**
 * The direct children of `box`: after every render, one added grows in, one removed shrinks away and the others slide
 * to their new places. Grounds and copies (hidden from readers) are not rows. A list narrowed by typing turns `exits`
 * off: what it drops would lie over the results taking its place.
 */
export function useFlip(box: RefObject<HTMLElement | null>, { exits = true, limit = 200 } = {}) {
  useLayoutEffect(() => {
    const root = box.current
    if (!root) return
    const rows = [...root.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.ariaHidden)
    flipItems(root, rows, (el) => el, limit, exits)
  })
}

/** Forgets where the rows were: the next look only measures (rows already brought into place by hand). */
export const forgetPlaces = (root: HTMLElement) => void places.delete(root)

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
