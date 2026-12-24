import { MOTION, reducedMotion } from './timing'

/*
 * One damped spring (stiffness 400, damping 38, mass 1) worked out in closed form. Its path is handed to the browser as
 * keyframes, so it runs off the main thread, and a change of target starts at the exact place and speed the last move
 * had reached.
 */
const STIFFNESS = 400
const DAMPING = 38
const W0 = Math.sqrt(STIFFNESS)
const ZETA = DAMPING / (2 * W0)
const WD = W0 * Math.sqrt(1 - ZETA * ZETA)
/** Keyframes per move: enough that the straight lines between them cannot be seen at 160 Hz. */
const STEPS = 34

/** Distance from the target, and speed, `t` seconds after leaving `x0` at speed `v0`. */
export function springAt(x0: number, v0: number, t: number) {
  const decay = Math.exp(-ZETA * W0 * t)
  const b = (v0 + ZETA * W0 * x0) / WD
  const s = Math.sin(WD * t)
  const c = Math.cos(WD * t)
  return { x: decay * (x0 * c + b * s), v: decay * (v0 * c - (ZETA * W0 * b + WD * x0) * s) }
}
/** The curve of a move that starts at rest, the same for every distance: a list of rows then needs two keyframes each. */
export const SPRING_EASE = `linear(${Array.from({ length: STEPS + 1 }, (_, i) =>
  i === STEPS ? 1 : +(1 - springAt(1, 0, ((i / STEPS) * MOTION.spring) / 1000).x).toFixed(5),
).join()})`

type Values = Record<string, number>
/** Numbers that travel together. `draw` turns them, and their speed, into the styles of the element. */
export class Spring<V extends Values> {
  private to: V
  private start?: { distance: Values; speed: Values }
  private anim?: Animation
  constructor(
    private el: HTMLElement,
    values: V,
    private draw: (values: V, speed: Partial<V>) => Record<string, string>,
  ) {
    this.to = { ...values }
    Object.assign(el.style, draw(values, {}))
  }
  /** Where the values are at this moment, and how fast they are going. */
  now(): { at: V; speed: Partial<V> } {
    const at = { ...this.to }
    const speed: Values = {}
    if (this.start && this.anim) {
      const ms = Number(this.anim.currentTime ?? MOTION.spring)
      for (const k in this.to) {
        const s = ms >= MOTION.spring ? { x: 0, v: 0 } : springAt(this.start.distance[k]!, this.start.speed[k]!, ms / 1000)
        ;(at as Values)[k] = this.to[k]! + s.x
        speed[k] = s.v
      }
    }
    return { at, speed: speed as Partial<V> }
  }
  /** Sets a new target. `jump` goes there at once; `from` starts these values somewhere else than where they are. */
  set(values: Partial<V>, { jump = false, from }: { jump?: boolean; from?: Partial<V> } = {}) {
    const same = Object.keys(values).every((k) => Math.abs(values[k]! - this.to[k]!) < 0.25)
    if (same && !jump && !from) return
    const { at, speed } = this.now()
    Object.assign(at, from)
    this.to = { ...this.to, ...values }
    this.anim?.cancel()
    this.anim = this.start = undefined
    Object.assign(this.el.style, this.draw(this.to, {}))
    if (jump || reducedMotion()) return
    const distance: Values = {}
    const start: Values = {}
    for (const k in this.to) {
      distance[k] = at[k]! - this.to[k]!
      start[k] = speed[k] ?? 0
    }
    this.start = { distance, speed: start }
    const frames = Array.from({ length: STEPS + 1 }, (_, i) => {
      const v: Values = {}
      const sp: Values = {}
      for (const k in this.to) {
        const s = i === STEPS ? { x: 0, v: 0 } : springAt(distance[k]!, start[k]!, ((i / STEPS) * MOTION.spring) / 1000)
        v[k] = this.to[k]! + s.x
        sp[k] = s.v
      }
      return this.draw(v as V, sp as Partial<V>)
    })
    const anim = this.el.animate(frames, { duration: MOTION.spring, easing: 'linear' })
    this.anim = anim
    anim.onfinish = () => {
      if (this.anim === anim) this.anim = this.start = undefined
    }
  }
}

/**
 * After a slide Chromium can keep hitting an element where it no longer is, so that it cannot be pointed at (seen on
 * rows that moved up in a scrolled list). Painting it once more, with a change nobody sees, puts it right.
 */
function repaint(el: HTMLElement) {
  const { filter } = el.style
  // A filter, not `opacity`: it adds to the element's own opacity (a dimmed or disabled row) instead of replacing it.
  el.style.filter = 'opacity(0.999)'
  requestAnimationFrame(() => (el.style.filter = filter))
}

/** The slide now playing on each element. */
const sliding = new WeakMap<Element, Animation>()
/** An element and how far it is from its place. */
export type Slide = [el: HTMLElement, dx: number, dy: number]
/** Slides elements from an offset to rest. One already on its way goes on from where it is. */
export function slideAll(moves: Slide[]) {
  // All of them are read before any is moved, so the styles are worked out once.
  const from = moves.map(([el, dx, dy]): Slide => {
    if (sliding.get(el)?.playState !== 'running') return [el, dx, dy]
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return [el, dx + m.m41, dy + m.m42]
  })
  const still = reducedMotion()
  for (const [el, dx, dy] of from) {
    sliding.get(el)?.cancel()
    if (still || (!dx && !dy)) continue
    const move = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], {
      duration: MOTION.spring,
      easing: SPRING_EASE,
    })
    sliding.set(el, move)
    move.onfinish = () => {
      if (sliding.get(el) !== move) return
      sliding.delete(el)
      repaint(el)
    }
  }
}
export const slideFrom = (...move: Slide) => slideAll([move])
