import { lite, watchFrames } from './budget'
import { boxOf } from './ghost'
import { EASE, EASE_SWEEP, reducedMotion } from './timing'

/*
 * The mark of a rare, weighty task that has succeeded: a ripple from where it was asked for, a band of light across that
 * control and a short burst of particles. It lies over the page without taking the pointer, and is taken away at once
 * when something fails or is cancelled. With less motion, or on a machine that cannot keep up, the control is only
 * ringed for a moment.
 */

const RIPPLE_MS = 620
const BURST_MS = 760
const SPARKS = 14
/** Downward pull on a particle, px/s². */
const GRAVITY = 520

let layer: HTMLElement | undefined
let timer: ReturnType<typeof setTimeout> | undefined

/** Takes away whatever is playing. */
export function stopEffects() {
  clearTimeout(timer)
  layer?.remove()
  layer = undefined
}

function piece(className: string, box: Partial<CSSStyleDeclaration>) {
  const el = document.createElement('i')
  el.className = className
  Object.assign(el.style, box)
  layer!.append(el)
  return el
}

/** The way of particle `i`: thrown upwards and out, then falling. */
function flight(i: number): Keyframe[] {
  // Spread over the upper half, each a little off its neighbour without chance, so every burst reads the same.
  const angle = Math.PI * (1.08 + (0.84 * i) / (SPARKS - 1))
  const speed = 130 + ((i * 53) % 90)
  const seconds = BURST_MS / 1000
  return Array.from({ length: 9 }, (_, n) => {
    const t = (n / 8) * seconds
    const x = Math.cos(angle) * speed * t
    const y = Math.sin(angle) * speed * t + (GRAVITY * t * t) / 2
    return { translate: `${x.toFixed(1)}px ${y.toFixed(1)}px`, opacity: n < 5 ? 1 : (8 - n) / 4, scale: String(1 - n / 16) }
  })
}

/** The controls success is marked on; each carries its name as `data-mark`. */
export type Mark = 'commit' | 'push' | 'branch' | 'batch' | 'tab'

/**
 * Plays the mark of success on the control the task was asked for with: the one so marked that is on screen, as views
 * kept out of sight hold controls of their own. Nothing when there is none.
 */
export function celebrate(mark: Mark) {
  if (document.hidden) return
  const anchor = [...document.querySelectorAll(`[data-mark="${mark}"]`)].find((el) => el.getBoundingClientRect().width > 0)
  if (!anchor || typeof anchor.animate !== 'function') return
  const r = anchor.getBoundingClientRect()
  stopEffects()
  layer = document.createElement('div')
  layer.className = 'fx-layer'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)
  const box = boxOf(anchor)
  const still = reducedMotion() || lite()
  const ring = piece('fx-ring', box)
  if (still) ring.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: BURST_MS, fill: 'forwards' })
  else {
    ring.animate([{ opacity: 1, scale: '1' }, { opacity: 0, scale: '1.6 2.2' }], { duration: RIPPLE_MS, easing: EASE, fill: 'forwards' })
    const sweep = piece('fx-sweep', box)
    sweep.append(document.createElement('i'))
    sweep.firstElementChild!.animate([{ translate: '-120% 0' }, { translate: '320% 0' }], {
      duration: RIPPLE_MS,
      easing: EASE_SWEEP,
      fill: 'both',
    })
    for (let i = 0; i < SPARKS; i++)
      piece('fx-spark', { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' }).animate(flight(i), {
        duration: BURST_MS,
        easing: 'linear',
        fill: 'forwards',
      })
    watchFrames()
  }
  timer = setTimeout(stopEffects, BURST_MS + 40)
}
