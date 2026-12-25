import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { offsetIn } from './flip'
import { Spring } from './spring'
import { MOTION } from './timing'

type Box = { x: number; y: number; w: number; h: number }
/** A change of row this soon (ms) after the last one is one of a quick series, and goes there in less time. */
const RAPID_MS = 200
const QUICK_MS = 120
/**
 * Moves one ground (the sliding pill of tabs, the highlight of a list) over whatever is current, by spring. The size is
 * set at once and the way there is a transform, so nothing is laid out while it moves. `stretch` lengthens it a little
 * along the way it goes, up to 6%.
 */
class Ground {
  private spring?: Spring<{ x: number; y: number; sx: number }>
  private last?: Box
  private over?: HTMLElement
  private movedAt = -Infinity
  constructor(
    private el: HTMLElement,
    private stretch: boolean,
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
    el.style.width = to.w + 'px'
    el.style.height = to.h + 'px'
    el.setAttribute('data-visible', '')
    this.spring ??= new Spring(el, { x: to.x, y: to.y, sx: 1 }, ({ x, y, sx }, speed) => {
      const pull = this.stretch ? 1 + Math.min(0.06, Math.abs(speed.x ?? 0) / 24000) : 1
      return { transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scaleX(${(sx * pull).toFixed(4)})` }
    })
    // A ground that was out of sight is simply there, and one whose row changes size stays on it: the row does not wait.
    const jump = !last || resized || (same && last.x === to.x && last.y === to.y)
    // On its way to a row of another width it starts at the width it had just then.
    const from = last && last.w !== to.w ? { sx: (this.spring.now().at.sx * last.w) / to.w } : undefined
    const now = performance.now()
    const quick = !same && now - this.movedAt < RAPID_MS
    if (!same) this.movedAt = now
    this.spring.set({ x: to.x, y: to.y, sx: 1 }, { jump, from, rate: quick ? MOTION.spring / QUICK_MS : 1 })
    this.last = to
  }
}

/**
 * Keeps one shared indicator over the element that matches `selector` inside `container`, so it glides between rows as
 * the selection moves. This hook only measures and writes straight to the DOM, so the list never renders again.
 *
 * The indicator and rows share a positioned ancestor, which may be an animated list inside the container.
 * Place it after every render, when the container resizes, and when any <details> inside it opens or closes.
 * A list with groups that fold by themselves needs a container as tall as its content, so that folding resizes it.
 */
export function useSharedIndicator(
  container: RefObject<HTMLElement | null>,
  indicator: RefObject<HTMLElement | null>,
  selector: string,
  stretch = false,
) {
  const ground = useRef<Ground>(undefined)
  const put = useCallback((resized: boolean) => {
    const box = container.current
    const mark = indicator.current
    if (!box || !mark) return
    ground.current ??= new Ground(mark, stretch)
    const target = box.querySelector<HTMLElement>(selector)
    // A folded <details> can preserve the row's layout height even while its contents are hidden.
    if (!target || target.closest('details:not([open])') || !target.offsetHeight) return ground.current.hide()
    // Offsets, not client rects: they do not count a slide the row itself is in.
    const { left: x, top: y } = offsetIn(target, mark.offsetParent ?? box)
    ground.current.place(target, { x, y, w: target.offsetWidth, h: target.offsetHeight }, resized)
  }, [container, indicator, selector, stretch])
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
