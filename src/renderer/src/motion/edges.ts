import { MOTION } from './timing'

/*
 * Says on a scrolling list whether there is more of it above (`data-more-above`) and below (`data-more-below`): the
 * styles fade that edge (`data-edges`) or draw the line under the bar it has gone under (`data-divider`).
 */

/** For a ref, or an effect, on the list itself; returns how to stop looking. */
export function scrollEdges(el: HTMLElement | null) {
  if (!el || typeof ResizeObserver !== 'function') return
  let frame = 0
  let settled: ReturnType<typeof setTimeout> | undefined
  const look = () => {
    frame = 0
    el.toggleAttribute('data-more-above', el.scrollTop > 1)
    el.toggleAttribute('data-more-below', el.scrollHeight - el.scrollTop - el.clientHeight > 1)
  }
  const soon = () => void (frame ||= requestAnimationFrame(look))
  // Rows that open or close their room are at their full height only once that is over.
  const changed = () => {
    soon()
    settled ||= setTimeout(() => {
      settled = undefined
      soon()
    }, MOTION.open + 60)
  }
  el.addEventListener('scroll', soon, { passive: true })
  el.addEventListener('toggle', changed, true)
  const sizes = new ResizeObserver(soon)
  sizes.observe(el)
  const rows = new MutationObserver(changed)
  rows.observe(el, { childList: true, subtree: true })
  soon()
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(settled)
    el.removeEventListener('scroll', soon)
    el.removeEventListener('toggle', changed, true)
    sizes.disconnect()
    rows.disconnect()
  }
}
