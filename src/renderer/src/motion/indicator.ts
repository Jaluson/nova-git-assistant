import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { offsetIn } from './flip'
import { Spring } from './spring'
import { MOTION } from './timing'

type Box = { x: number; y: number; w: number; h: number }
/** A change of row this soon (ms) after the last one is one of a quick series, and goes there in less time. */
const RAPID_MS = 200
const QUICK_MS = 120
/** How long (s) the far end of a moving ground lags behind, and the most (px) it is drawn out by it. */
const TRAIL = 0.03
const LONGEST = 24
/** How much (px, each side) a drawn out ground thins. */
const THINNEST = 2
/** How far a ground moving at `speed` (px/s) along a side of length `side` is drawn out. */
const drawnOut = (speed: number, side: number) => Math.min(Math.abs(speed) * TRAIL, LONGEST, side * 0.4)

/**
 * The shape of a ground at (x, y), `w` by `h` before `sx` widens it, moving at (vx, vy): like a drop, its front arrives
 * on time, its back trails behind and it thins between the two. At rest it is its own shape again.
 */
export function liquid(x: number, y: number, sx: number, w: number, h: number, vx = 0, vy = 0) {
  const ex = drawnOut(vx, w)
  const ey = drawnOut(vy, h)
  const thinX = Math.min(THINNEST, ey * 0.15)
  const thinY = Math.min(THINNEST, ex * 0.1)
  // It scales from the middle of its left edge (transform-origin): what is added above and below is split in two.
  const left = x - (vx > 0 ? ex : 0) + thinX
  const top = y + (vy > 0 ? -ey / 2 : ey / 2)
  const kx = w ? (w * sx + ex - 2 * thinX) / w : sx
  const ky = h ? (h + ey - 2 * thinY) / h : 1
  return `translate(${left.toFixed(2)}px, ${top.toFixed(2)}px) scale(${kx.toFixed(4)}, ${ky.toFixed(4)})`
}
/**
 * Keeps one ground (the pill of tabs, the highlight of a list) on whatever is current. The size is set at once and the
 * way there is a transform, so nothing is laid out while it moves. It glides to another row or tab by spring, drawn out
 * like a drop on the way, and goes along with its own row when that row moves.
 */
class Ground {
  private spring?: Spring<{ x: number; y: number; sx: number }>
  private last?: Box
  private over?: HTMLElement
  private movedAt = -Infinity
  private size = { w: 0, h: 0 }
  constructor(private el: HTMLElement) {}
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
    el.style.width = to.w + 'px'
    el.style.height = to.h + 'px'
    el.setAttribute('data-visible', '')
    this.size = { w: to.w, h: to.h }
    this.spring ??= new Spring(el, { x: to.x, y: to.y, sx: 1 }, ({ x, y, sx }, speed) => ({
      transform: liquid(x, y, sx, this.size.w, this.size.h, speed.x, speed.y),
    }))
    // A ground that was out of sight is simply there, and one whose row changes size stays on it: the row does not wait.
    const jump = !last || resized || (same && last.x === to.x && last.y === to.y)
    // On its way to a row of another width it starts at the width it had just then.
    const from = !jump && last && last.w !== to.w ? { sx: (this.spring.now().at.sx * last.w) / to.w } : undefined
    const now = performance.now()
    const quick = !same && now - this.movedAt < RAPID_MS
    if (!same) this.movedAt = now
    this.spring.set({ x: to.x, y: to.y, sx: 1 }, { jump, from, rate: quick ? MOTION.spring / QUICK_MS : 1 })
    this.last = to
  }
}

/**
 * Keeps one shared indicator over the element that matches `selector` inside `container`, so it follows the selection:
 * gliding between rows. This hook only measures and writes straight to the DOM, so the list never renders again.
 *
 * The indicator and rows share a positioned ancestor, which may be an animated list inside the container.
 * Place it after every render, when the container resizes, and when any <details> inside it opens or closes.
 * A list with groups that fold by themselves needs a container as tall as its content, so that folding resizes it.
 */
export function useSharedIndicator(
  container: RefObject<HTMLElement | null>,
  indicator: RefObject<HTMLElement | null>,
  selector: string,
) {
  const ground = useRef<Ground>(undefined)
  const put = useCallback((resized: boolean) => {
    const box = container.current
    const mark = indicator.current
    if (!box || !mark) return
    ground.current ??= new Ground(mark)
    const target = box.querySelector<HTMLElement>(selector)
    // A folded <details> can preserve the row's layout height even while its contents are hidden.
    if (!target || target.closest('details:not([open])') || !target.offsetHeight) return ground.current.hide()
    // Offsets, not client rects: they do not count a slide the row itself is in.
    const { left: x, top: y } = offsetIn(target, mark.offsetParent ?? box)
    ground.current.place(target, { x, y, w: target.offsetWidth, h: target.offsetHeight }, resized)
  }, [container, indicator, selector])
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
