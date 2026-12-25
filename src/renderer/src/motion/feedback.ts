import { watchFrames } from './budget'
import { boxOf, playOut } from './ghost'
import { MOTION, reducedMotion } from './timing'

/*
 * What every control answers the hand with, set up once for the window. A press lights the control from the point it was
 * pressed at, at once and briefly, as it happens too often for more. A control marked `data-magnet` leans a little
 * towards the pointer. Neither takes the pointer nor changes what React drew.
 */

const PRESSABLE = 'button, summary, [role=option]'
/** How far (px) a magnetic control leans at most. */
const LEAN = 3

/** Lights `el` from the point (x, y) of the window. The light lies over it, in the same top layer. */
function light(el: Element, x: number, y: number) {
  if (el.matches(':disabled, [aria-disabled=true]')) return
  const r = el.getBoundingClientRect()
  if (!r.width || typeof el.animate !== 'function') return
  const glow = document.createElement('span')
  glow.className = 'fx-press'
  glow.setAttribute('aria-hidden', 'true')
  if (el.matches('.primary')) glow.dataset.on = 'accent'
  Object.assign(glow.style, boxOf(el))
  glow.style.setProperty('--x', x - r.left + 'px')
  glow.style.setProperty('--y', y - r.top + 'px')
  ;(el.closest('dialog[open], [popover]:popover-open') ?? document.body).append(glow)
  playOut(glow, [{ opacity: 1 }, { opacity: 0 }], MOTION.open)
}

/** Installs the press light and the magnetic lean; returns how to take them away. */
export function installFeedback() {
  let leaning: HTMLElement | undefined
  /** Where the leaning control stood before it leaned: read once, not on every move. */
  let stood: DOMRect | undefined
  const rest = () => {
    if (leaning) leaning.style.translate = ''
    leaning = undefined
  }
  const press = (e: PointerEvent) => {
    const el = e.button === 0 && e.target instanceof Element ? e.target.closest(PRESSABLE) : null
    if (el) light(el, e.clientX, e.clientY)
  }
  // Enter and Space light what has the focus, from its middle.
  const key = (e: KeyboardEvent) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return
    const el = e.target instanceof Element ? e.target.closest(PRESSABLE) : null
    if (!el) return
    const r = el.getBoundingClientRect()
    light(el, r.left + r.width / 2, r.top + r.height / 2)
  }
  const move = (e: PointerEvent) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-magnet]') : null
    if (el !== leaning) rest()
    // Off itself, or a group whose main button is off: it stays put.
    if (!el || reducedMotion() || el.matches(':disabled, :has(> :disabled:first-child)')) return
    if (el !== leaning) stood = el.getBoundingClientRect()
    const r = stood!
    // From the middle of the control, -1 to 1 at its edges.
    const at = (p: number, from: number, size: number) => Math.max(-1, Math.min(1, ((p - from) / size) * 2 - 1))
    leaning = el
    el.style.translate = `${(at(e.clientX, r.left, r.width) * LEAN).toFixed(1)}px ${(at(e.clientY, r.top, r.height) * LEAN).toFixed(1)}px`
  }
  document.addEventListener('pointerdown', press, true)
  document.addEventListener('keydown', key, true)
  document.addEventListener('pointermove', move, { passive: true })
  document.documentElement.addEventListener('pointerleave', rest)
  document.addEventListener('dragstart', watchFrames)
  return () => {
    rest()
    document.removeEventListener('pointerdown', press, true)
    document.removeEventListener('keydown', key, true)
    document.removeEventListener('pointermove', move)
    document.documentElement.removeEventListener('pointerleave', rest)
    document.removeEventListener('dragstart', watchFrames)
  }
}
