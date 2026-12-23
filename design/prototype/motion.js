// The motion rules of the prototype. Everything runs on the compositor (transform, opacity) and can be cut short.
export const T = { press: 100, fast: 140, base: 200, page: 280, modal: 280, open: 300, shut: 220, exit: 160 }
export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
let rate = 1
export const setRate = (r) => (rate = r)
export const slow = (ms) => ms / rate

export function play(el, frames, opts) {
  const a = el.animate(frames, { fill: 'both', ...opts })
  a.playbackRate = rate
  return a
}

/* A damped spring (400 / 38 / 1) worked out in closed form, so a change of target starts at the exact place and
   speed the last move had reached. */
const K = 400, C = 38, W0 = Math.sqrt(K), Z = C / (2 * Math.sqrt(K)), WD = W0 * Math.sqrt(1 - Z * Z)
const at = (x0, v0, t) => {
  const e = Math.exp(-Z * W0 * t), b = (v0 + Z * W0 * x0) / WD
  const s = Math.sin(WD * t), c = Math.cos(WD * t)
  return { x: e * (x0 * c + b * s), v: e * (v0 * c - (Z * W0 * b + WD * x0) * s) }
}
export const SPRING_MS = 380
const STEPS = 38

/** One or more numbers that travel together by spring; `draw` turns them (and their speed) into keyframe styles. */
export class Spring {
  constructor(el, values, draw) {
    this.el = el; this.draw = draw; this.to = { ...values }; this.start = null
    Object.assign(el.style, draw(values, {}))
  }
  now() {
    const out = { p: { ...this.to }, v: {} }
    if (!this.start) return out
    const t = (this.anim?.currentTime ?? SPRING_MS) / 1000
    for (const k in this.to) {
      const s = t * 1000 >= SPRING_MS ? { x: 0, v: 0 } : at(this.start.d[k], this.start.v[k], t)
      out.p[k] = this.to[k] + s.x; out.v[k] = s.v
    }
    return out
  }
  set(values, jump) {
    const same = Object.keys(values).every((k) => Math.abs(values[k] - this.to[k]) < .25)
    if (same && !jump) return
    const { p, v } = this.now()
    this.to = { ...this.to, ...values }
    this.anim?.cancel(); this.anim = null; this.start = null
    Object.assign(this.el.style, this.draw(this.to, {}))
    if (jump || calm()) return
    const d = {}, v0 = {}
    for (const k in this.to) { d[k] = p[k] - this.to[k]; v0[k] = v[k] ?? 0 }
    this.start = { d, v: v0 }
    const frames = []
    for (let i = 0; i <= STEPS; i++) {
      const vals = {}, sp = {}
      for (const k in this.to) { const s = i === STEPS ? { x: 0, v: 0 } : at(d[k], v0[k], (i / STEPS) * (SPRING_MS / 1000)); vals[k] = this.to[k] + s.x; sp[k] = s.v }
      frames.push(this.draw(vals, sp))
    }
    const a = this.el.animate(frames, { duration: SPRING_MS, easing: 'linear' })
    a.playbackRate = rate
    this.anim = a
    a.onfinish = () => { if (this.anim === a) { this.anim = null; this.start = null } }
  }
}
export const springFrames = (from, draw) => {
  const f = []
  for (let i = 0; i <= STEPS; i++) f.push(draw(i === STEPS ? 0 : at(from, 0, (i / STEPS) * (SPRING_MS / 1000)).x))
  return f
}

/** Slides `el` from an offset to rest; one already on its way goes on from where it is. */
const going = new WeakMap()
export function slideFrom(el, dx, dy, ms = SPRING_MS) {
  const old = going.get(el)
  if (old && old.playState === 'running') { const m = new DOMMatrixReadOnly(getComputedStyle(el).transform); dx += m.m41; dy += m.m42 }
  old?.cancel()
  if (calm() || (!dx && !dy)) return
  const a = play(el, springFrames(1, (k) => ({ transform: `translate(${dx * k}px, ${dy * k}px)` })), { duration: ms, easing: 'linear', fill: 'none' })
  going.set(el, a)
  return a
}
/** Moves the marked children of `root` from where they were before `change` to where it puts them. */
export function flip(root, change) {
  const list = () => [...root.querySelectorAll('[data-key]')]
  const before = new Map(list().map((el) => [el.dataset.key, el.getBoundingClientRect()]))
  change()
  for (const el of list()) {
    const b = before.get(el.dataset.key), r = el.getBoundingClientRect()
    if (b) slideFrom(el, b.left - r.left, b.top - r.top)
    else if (!calm()) play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: T.base, easing: EASE, fill: 'none' })
  }
}
