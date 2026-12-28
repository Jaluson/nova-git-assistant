/* The light on the edges of panels and of what floats: a soft spot that trails the pointer. */

import { lite } from '@/motion/budget'
import { reducedMotion } from '@/motion/timing'

/** The ground of every panel and floating surface now on the page. */
const panes = new Set<HTMLElement>()
/** Ref of such a ground: its edge takes the light. */
export function pane(glass: HTMLElement | null) {
  if (!glass) return
  panes.add(glass)
  return () => {
    panes.delete(glass)
  }
}

/* ------------------------------------------------------------------ light on the edges --- */
const far = -999
let to = { x: far, y: far }
let at = { x: far, y: far }
let frame = 0
/** How far the light reaches (half of `.g-edge > i`). */
const REACH = 130
/** `on`: the light is on this panel's edge, so its spot has to be moved along or taken away. */
let lit: { box: DOMRect; spot: HTMLElement; on: boolean }[] = []
let measured = 0
function step() {
  frame = 0
  at = { x: at.x + (to.x - at.x) * 0.16, y: at.y + (to.y - at.y) * 0.16 }
  // Only panels the light reaches are drawn again.
  for (const panel of lit) {
    const { box, spot, on } = panel
    panel.on = at.x > box.left - REACH && at.x < box.right + REACH && at.y > box.top - REACH && at.y < box.bottom + REACH
    if (panel.on) spot.style.transform = `translate(${(at.x - box.left).toFixed(1)}px, ${(at.y - box.top).toFixed(1)}px)`
    else if (on) spot.style.transform = ''
  }
  if (Math.abs(to.x - at.x) + Math.abs(to.y - at.y) > 0.5) frame = requestAnimationFrame(step)
}
function follow(e: PointerEvent) {
  // Trailing the pointer is movement for its own sake: with less motion asked for, or frames being lost, the edges stay
  // as they are.
  if (reducedMotion() || lite()) return dim()
  if (at.x === far) at = { x: e.clientX, y: e.clientY }
  to = { x: e.clientX, y: e.clientY }
  // Where the panels are, looked up now and then rather than on every move.
  if (e.timeStamp - measured > 400) {
    measured = e.timeStamp
    lit = [...panes].flatMap((glass) => {
      const box = glass.getBoundingClientRect()
      const spot = glass.querySelector<HTMLElement>('.g-edge > i')
      return box.width && spot ? [{ box, spot, on: !!spot.style.transform }] : []
    })
  }
  frame ||= requestAnimationFrame(step)
}
function dim() {
  cancelAnimationFrame(frame)
  frame = 0
  for (const { spot } of lit) spot.style.transform = ''
  lit = []
  measured = 0
  at = { x: far, y: far }
}
/** Turns on the soft light that trails the pointer along the edges; returns how to turn it off. */
export function edgeLight() {
  addEventListener('pointermove', follow, { passive: true })
  return () => {
    removeEventListener('pointermove', follow)
    dim()
  }
}
