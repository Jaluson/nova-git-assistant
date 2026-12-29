import { sleepWhenUnwatched } from './asleep'
import { still, watchFrames } from './budget'
import { boxOf, playOut, topLayerOf } from './ghost'
import { EASE, MOTION, reducedMotion } from './timing'

/*
 * What every control answers the hand with, set up once for the window. A press sends a ripple of light from the point it
 * was pressed at, within the control's outline, at once and briefly, as it happens too often for more. A control marked
 * `data-magnet` leans a little towards the pointer, one marked `data-spot` is lit where the pointer is, and the layers of
 * a drawing inside `data-parallax` shift against each other with it. None of them takes the pointer or changes what
 * React drew.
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
  topLayerOf(el).append(glow)
  if (!still()) spread(glow, x - r.left, y - r.top, r)
  playOut(glow, [{ opacity: 1 }, { opacity: 0 }], MOTION.open)
}

/** The ripple inside `glow`: a disc that grows from (x, y) until it covers the far corner. */
function spread(glow: HTMLElement, x: number, y: number, { width, height }: DOMRect) {
  const reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
  const wave = document.createElement('i')
  Object.assign(wave.style, { left: x - reach + 'px', top: y - reach + 'px', width: 2 * reach + 'px', height: 2 * reach + 'px' })
  glow.append(wave)
  wave.animate([{ scale: '0.15' }, { scale: '1' }], { duration: MOTION.open, easing: EASE, fill: 'forwards' })
}

/**
 * Says on <html> that something of the app is being dragged (`data-drag`), so that tools with no part in it step back.
 * No pointer events arrive during a drag, so the next one ends it even when the dragged row has left the page and
 * reports nothing.
 */
function dragMarks() {
  const root = document.documentElement
  let pending: ReturnType<typeof setTimeout> | undefined
  const ends = ['dragend', 'drop', 'pointerdown', 'pointermove'] as const
  /** Listened for only while something is dragged: the pointer moves all the time. */
  const end = () => {
    clearTimeout(pending)
    delete root.dataset.drag
    for (const name of ends) document.removeEventListener(name, end, { capture: true })
  }
  const start = (e: DragEvent) => {
    watchFrames()
    if (e.defaultPrevented || !(e.target instanceof Element) || !e.target.closest('[draggable=true]')) return
    // Not in this event: a change of the page at once would end the drag in Chromium.
    pending = setTimeout(() => (root.dataset.drag = ''))
    for (const name of ends) document.addEventListener(name, end, { capture: true, passive: true })
  }
  document.addEventListener('dragstart', start)
  return () => {
    end()
    document.removeEventListener('dragstart', start)
  }
}

/**
 * What follows the pointer: the light of `data-spot`, the layers of `data-parallax` and the lean of `data-magnet`.
 * However many moves arrive, only the last one of a frame is drawn, and each box is read once for it. The layers and the
 * lean go back when the pointer leaves them or the window.
 */
function followPointer() {
  let leaning: HTMLElement | undefined
  /** Where the leaning control stood before it leaned: read once, not on every move. */
  let stood: DOMRect | undefined
  let tilted: HTMLElement | undefined
  let latest: PointerEvent | undefined
  let frame = 0
  const drop = () => {
    cancelAnimationFrame(frame)
    frame = 0
  }
  const upright = () => {
    if (leaning) leaning.style.translate = ''
    leaning = undefined
  }
  const level = () => {
    tilted?.style.removeProperty('--tilt-x')
    tilted?.style.removeProperty('--tilt-y')
    tilted = undefined
  }
  const rest = () => {
    drop()
    upright()
    level()
  }
  const lean = (target: Element, e: PointerEvent) => {
    const el = target.closest<HTMLElement>('[data-magnet]')
    if (el !== leaning) upright()
    // Off itself, or a group whose main button is off: it stays put.
    if (!el || reducedMotion() || el.matches(':disabled, :has(> :disabled:first-child)')) return
    if (el !== leaning) stood = el.getBoundingClientRect()
    const r = stood!
    // From the middle of the control, -1 to 1 at its edges.
    const at = (p: number, from: number, size: number) => Math.max(-1, Math.min(1, ((p - from) / size) * 2 - 1))
    leaning = el
    el.style.translate = `${(at(e.clientX, r.left, r.width) * LEAN).toFixed(1)}px ${(at(e.clientY, r.top, r.height) * LEAN).toFixed(1)}px`
  }
  const shine = (target: Element, e: PointerEvent) => {
    const spot = target.closest<HTMLElement>('[data-spot]')
    if (!spot) return
    const r = spot.getBoundingClientRect()
    spot.style.setProperty('--spot-x', e.clientX - r.left + 'px')
    spot.style.setProperty('--spot-y', e.clientY - r.top + 'px')
  }
  const tilt = (target: Element, e: PointerEvent) => {
    const deep = target.closest<HTMLElement>('[data-parallax]')
    if (deep !== tilted) level()
    if (!deep) return
    const r = deep.getBoundingClientRect()
    if (!r.width || !r.height) return
    tilted = deep
    deep.style.setProperty('--tilt-x', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3))
    deep.style.setProperty('--tilt-y', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3))
  }
  const draw = () => {
    frame = 0
    const e = latest!
    if (!(e.target instanceof Element)) return
    lean(e.target, e)
    if (still()) return level()
    shine(e.target, e)
    tilt(e.target, e)
  }
  const move = (e: PointerEvent) => {
    // A finger has no place to lean towards, and a held button is busy with something else.
    if (e.pointerType === 'touch' || e.buttons) return
    latest = e
    frame ||= requestAnimationFrame(draw)
  }
  document.addEventListener('pointermove', move, { passive: true })
  // A move still waiting must not shift what is being pressed.
  document.addEventListener('pointerdown', drop, true)
  document.documentElement.addEventListener('pointerleave', rest)
  addEventListener('blur', rest)
  return () => {
    rest()
    document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerdown', drop, true)
    document.documentElement.removeEventListener('pointerleave', rest)
    removeEventListener('blur', rest)
  }
}

/**
 * When the user asks for less motion while something is on its way, that thing is taken to its end at once rather than
 * played out. Looping animations have no end: the stylesheet stops those under the same query.
 */
function settleWhenReduced() {
  const query = matchMedia('(prefers-reduced-motion: reduce)')
  const settle = () => {
    if (!query.matches) return
    for (const a of document.getAnimations()) {
      if (a.effect?.getTiming().iterations === Infinity) continue
      try {
        a.finish()
      } catch {
        // Not finishable (a playback rate of 0, say): it ends on its own.
      }
    }
  }
  query.addEventListener('change', settle)
  return () => query.removeEventListener('change', settle)
}

/** Installs what is described above; returns how to take it away. */
export function installFeedback() {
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
  document.addEventListener('pointerdown', press, true)
  document.addEventListener('keydown', key, true)
  const unfollow = followPointer()
  const unmark = dragMarks()
  const unwatch = sleepWhenUnwatched()
  const unsettle = settleWhenReduced()
  return () => {
    unsettle()
    unwatch()
    unmark()
    unfollow()
    document.removeEventListener('pointerdown', press, true)
    document.removeEventListener('keydown', key, true)
  }
}
