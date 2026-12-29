import { MOTION, reducedMotion } from './timing'

/*
 * One damped spring (stiffness 200, damping 27, mass 1) worked out in closed form. Its path is handed to the browser as
 * keyframes, so it runs off the main thread, and a change of target starts at the exact place and speed the last move
 * had reached.
 */
/** Stiffness and damping of a spring of mass 1. */
export type SpringSpec = { k: number; c: number }
/** What things that change place or size settle by: it barely overshoots. */
export const SPRING: SpringSpec = { k: 200, c: 27 }
/**
 * For small controls only (a press let go, a thumb, a notice popping in): about 5% past the target and back. Never for
 * opacity, colour, layout sizes, rows of a list, large surfaces or exits.
 */
export const ELASTIC: SpringSpec = { k: 236.25, c: 21 }
/** Keyframes per move: enough that the straight lines between them cannot be seen at 160 Hz. */
const STEPS = 34

/** Distance from the target, and speed, `t` seconds after leaving `x0` at speed `v0`. */
export function springAt(x0: number, v0: number, t: number, { k, c: damping }: SpringSpec = SPRING) {
  const w0 = Math.sqrt(k)
  const zeta = damping / (2 * w0)
  const wd = w0 * Math.sqrt(1 - zeta * zeta)
  const decay = Math.exp(-zeta * w0 * t)
  const b = (v0 + zeta * w0 * x0) / wd
  const s = Math.sin(wd * t)
  const c = Math.cos(wd * t)
  return { x: decay * (x0 * c + b * s), v: decay * (v0 * c - (zeta * w0 * b + wd * x0) * s) }
}
/** The curve of a move that starts at rest, the same for every distance: a list of rows then needs two keyframes each. */
const curve = (spec: SpringSpec, ms: number) =>
  `linear(${Array.from({ length: STEPS + 1 }, (_, i) =>
    i === STEPS ? 1 : +(1 - springAt(1, 0, ((i / STEPS) * ms) / 1000, spec).x).toFixed(5),
  ).join()})`
export const SPRING_EASE = curve(SPRING, MOTION.spring)
/** The elastic spring as an easing over MOTION.elastic (--ease-elastic in tokens.css). */
export const ELASTIC_EASE = curve(ELASTIC, MOTION.elastic)

type Values = Record<string, number>
/**
 * Numbers that travel together. `draw` turns them into the styles of the element; `speed` (per second, nothing at rest)
 * lets it shape what is under way, such as a ground that trails behind itself.
 */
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
  /**
   * Sets a new target. `jump` goes there at once; `from` starts these values somewhere else than where they are; `rate`
   * plays the way there that many times faster.
   */
  set(values: Partial<V>, { jump = false, from, rate = 1 }: { jump?: boolean; from?: Partial<V>; rate?: number } = {}) {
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
      const going: Values = {}
      for (const k in this.to) {
        const s = i === STEPS ? { x: 0, v: 0 } : springAt(distance[k]!, start[k]!, ((i / STEPS) * MOTION.spring) / 1000)
        v[k] = this.to[k]! + s.x
        going[k] = s.v
      }
      return this.draw(v as V, going as Partial<V>)
    })
    const anim = this.el.animate(frames, { duration: MOTION.spring, easing: 'linear' })
    if (rate !== 1) anim.playbackRate = rate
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
/** An element, how far it is from its place, and how long (ms) it waits before setting out. */
export type Slide = [el: HTMLElement, dx: number, dy: number, delay?: number]
/** Slides elements from an offset to rest. One already on its way goes on from where it is. */
export function slideAll(moves: Slide[]) {
  // All of them are read before any is moved, so the styles are worked out once.
  const from = moves.map(([el, dx, dy, delay]): Slide => {
    if (sliding.get(el)?.playState !== 'running') return [el, dx, dy, delay]
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return [el, dx + m.m41, dy + m.m42, delay]
  })
  const still = reducedMotion()
  for (const [el, dx, dy, delay] of from) {
    sliding.get(el)?.cancel()
    if (still || (!dx && !dy)) continue
    const move = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], {
      duration: MOTION.spring,
      easing: SPRING_EASE,
      delay,
      fill: delay ? 'backwards' : 'none',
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

/** The most speed (px/s) carried into the way home: more would swing a thing over its neighbour, out from under a press. */
const FASTEST = 600
/** The way home now playing on each element let go by hand. It moves by `translate`, beside any `transform`. */
const settling = new WeakMap<Element, Animation>()

/** Stops an element on its way home and says how far from its place it had got, for a hand that takes it again. */
export function catchSettling(el: HTMLElement) {
  const running = settling.get(el)
  if (running?.playState !== 'running') return 0
  const x = parseFloat(getComputedStyle(el).translate) || 0
  running.cancel()
  return x
}

/** Brings `el`, let go `dx` to the side of its place while moving at `vx` (px/s), to rest there: the speed carries on. */
export function settleFrom(el: HTMLElement, dx: number, vx = 0) {
  settling.get(el)?.cancel()
  if (reducedMotion() || typeof el.animate !== 'function' || !dx) return
  const speed = Math.max(-FASTEST, Math.min(FASTEST, vx))
  const frames = Array.from({ length: STEPS + 1 }, (_, i) => {
    const x = i === STEPS ? 0 : springAt(dx, speed, ((i / STEPS) * MOTION.spring) / 1000).x
    return { translate: `${x.toFixed(2)}px 0px` }
  })
  settling.set(el, el.animate(frames, { duration: MOTION.spring, easing: 'linear' }))
}
