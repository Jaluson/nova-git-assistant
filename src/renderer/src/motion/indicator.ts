import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { offsetIn } from './flip'
import { ghostOf, playOut } from './ghost'
import { Spring } from './spring'
import { EASE, MOTION, reducedMotion } from './timing'

type Box = { x: number; y: number; w: number; h: number }
/** A change of row this soon (ms) after the last one is one of a quick series, and goes there in less time. */
const RAPID_MS = 200
const QUICK_MS = 120
/** The size, of its own, that a ground surfaces from and sinks to. */
const SUNK = 0.85
/** A ground coming up where it lies. It scales from its left edge (transform-origin), so it is moved in as it shrinks. */
function surfacing({ x, y, w }: Box): Keyframe[] {
  const at = (scale: number) => `translate(${x + (w * (1 - scale)) / 2}px, ${y}px) scale(${scale})`
  return [{ opacity: 0, transform: at(reducedMotion() ? 1 : SUNK) }, { opacity: 1, transform: at(1) }]
}
/**
 * Keeps one ground (the pill of tabs, the highlight of a list) on whatever is current. The size is set at once and the
 * way there is a transform, so nothing is laid out while it moves. A list's highlight glides to another row by spring.
 * With `swaps` it does not travel: a copy sinks where it was and it surfaces on the new one. Either way it goes along
 * with its own row when that row moves.
 */
class Ground {
  private spring?: Spring<{ x: number; y: number; sx: number }>
  private last?: Box
  private over?: HTMLElement
  private movedAt = -Infinity
  constructor(
    private el: HTMLElement,
    private swaps: boolean,
  ) {}
  hide() {
    this.el.removeAttribute('data-visible')
    this.last = this.over = undefined
  }
  /** `resized`: the list became wider or narrower, and its rows with it. */
  place(over: HTMLElement, to: Box, resized: boolean) {
    const { el, last } = this
    const same = this.over === over
    this.over = over
    if (last && last.x === to.x && last.y === to.y && last.w === to.w && last.h === to.h) return
    // Where it sinks, when it is swapped rather than carried.
    const sunk = this.swaps && !same ? last : undefined
    if (sunk) {
      const ghost = ghostOf(el)
      el.after(ghost)
      playOut(ghost, surfacing(sunk).reverse(), MOTION.exit)
    }
    el.style.width = to.w + 'px'
    el.style.height = to.h + 'px'
    el.setAttribute('data-visible', '')
    this.spring ??= new Spring(el, { x: to.x, y: to.y, sx: 1 }, ({ x, y, sx }) => ({
      transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scaleX(${sx.toFixed(4)})`,
    }))
    // A ground that was out of sight is simply there, and one whose row changes size stays on it: the row does not wait.
    const jump = !!sunk || !last || resized || (same && last.x === to.x && last.y === to.y)
    // On its way to a row of another width it starts at the width it had just then.
    const from = !jump && last && last.w !== to.w ?{ sx: (this.spring.now().at.sx * last.w) / to.w } : undefined
    const now = performance.now()
    const quick = !same && now - this.movedAt < RAPID_MS
    if (!same) this.movedAt = now
    this.spring.set({ x: to.x, y: to.y, sx: 1 }, { jump, from, rate: quick ? MOTION.spring / QUICK_MS : 1 })
    if (sunk) el.animate(surfacing(to), { duration: MOTION.base, easing: EASE })
    this.last = to
  }
}

/**
 * Keeps one shared indicator over the element that matches `selector` inside `container`, so it follows the selection:
 * gliding between rows, or with `swaps` sinking at the old one and surfacing on the new. This hook only measures and
 * writes straight to the DOM, so the list never renders again.
 *
 * The indicator and rows share a positioned ancestor, which may be an animated list inside the container.
 * Place it after every render, when the container resizes, and when any <details> inside it opens or closes.
 * A list with groups that fold by themselves needs a container as tall as its content, so that folding resizes it.
 */
export function useSharedIndicator(
  container: RefObject<HTMLElement | null>,
  indicator: RefObject<HTMLElement | null>,
  selector: string,
  swaps = false,
) {
  const ground = useRef<Ground>(undefined)
  const put = useCallback((resized: boolean) => {
    const box = container.current
    const mark = indicator.current
    if (!box || !mark) return
    ground.current ??= new Ground(mark, swaps)
    const target = box.querySelector<HTMLElement>(selector)
    // A folded <details> can preserve the row's layout height even while its contents are hidden.
    if (!target || target.closest('details:not([open])') || !target.offsetHeight) return ground.current.hide()
    // Offsets, not client rects: they do not count a slide the row itself is in.
    const { left: x, top: y } = offsetIn(target, mark.offsetParent ?? box)
    ground.current.place(target, { x, y, w: target.offsetWidth, h: target.offsetHeight }, resized)
  }, [container, indicator, selector, swaps])
  const place = useCallback(() => put(false), [put])

  // Every render: the selection may have moved. Only writes styles, so it is cheap.
  useLayoutEffect(() => place())

  useEffect(() => {
    const box = container.current
    if (!box) return
    let width = box.offsetWidth
    const observer = new ResizeObserver(() => {
      const before = width
      width = box.offsetWidth
      put(width !== before)
    })
    observer.observe(box)
    // <details> toggles do not bubble, so listen in the capture phase.
    box.addEventListener('toggle', place, true)
    return () => {
      observer.disconnect()
      box.removeEventListener('toggle', place, true)
    }
  }, [container, place, put])
  /** For a selection that moves without a render, such as the focus. */
  return place
}
