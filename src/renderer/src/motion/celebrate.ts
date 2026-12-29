import { still, watchFrames } from './budget'
import { boxOf, topLayerOf } from './ghost'
import { EASE, EASE_SWEEP } from './timing'

/*
 * The mark of a rare, weighty task that has succeeded: a ripple from where it was asked for, a band of light across that
 * control and a short burst of particles. It lies over the page without taking the pointer, and is taken away at once
 * when something fails or is cancelled. With less motion, or on a machine that cannot keep up, the control is only
 * ringed for a moment. Two smaller ones: a few sparks for something made a favourite, and a row that was removed
 * crumbling where it was; neither plays with less motion or on such a machine.
 */

const RIPPLE_MS = 620
const BURST_MS = 760
const SPARKS = 14
const SPARKLE_MS = 420
const CRUMBLE_MS = 420
/** Pieces, in two lines, that removed rows break into: up to 28 a row, about twice that in all. */
const CRUMBS = 28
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

function sheet(over: Element = document.body) {
  const el = document.createElement('div')
  el.className = 'fx-layer'
  el.setAttribute('aria-hidden', 'true')
  over.append(el)
  return el
}

function piece(on: Element, className: string, box: Partial<CSSStyleDeclaration>) {
  const el = document.createElement('i')
  el.className = className
  Object.assign(el.style, box)
  on.append(el)
  return el
}

/** A spark at the middle of `r`. */
const spark = (on: Element, r: DOMRect) =>
  piece(on, 'fx-spark', { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' })

/** A few sparks around `anchor`, for a thing just made a favourite. */
export function sparkle(anchor: Element) {
  if (still() || typeof anchor.animate !== 'function') return
  const r = anchor.getBoundingClientRect()
  const on = sheet(topLayerOf(anchor))
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * 2 * i) / 8
    const reach = 14 + (i % 2) * 5
    spark(on, r).animate(
      [
        { translate: '0px 0px', opacity: 1, scale: '1' },
        { opacity: 1, offset: 0.6 },
        { translate: `${(Math.cos(angle) * reach).toFixed(1)}px ${(Math.sin(angle) * reach).toFixed(1)}px`, opacity: 0, scale: '0.4' },
      ],
      { duration: SPARKLE_MS, easing: 'ease-out', fill: 'forwards' },
    )
  }
  setTimeout(() => on.remove(), SPARKLE_MS + 40)
}

/** Breaks what stood in each of `boxes` into pieces that drift off and fade; more rows share the pieces. */
export function crumble(boxes: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>[]) {
  if (still() || !boxes.length) return
  const on = sheet()
  const across = Math.max(3, Math.min(CRUMBS / 2, Math.floor(CRUMBS / boxes.length)))
  for (const box of boxes)
    for (let i = 0; i < across * 2; i++) {
      const column = i % across
      const line = Math.floor(i / across)
      // Each goes its own way without chance, so every removal reads the same.
      const x = ((i * 37) % 29) - 14
      const y = ((i * 53) % 23) - 6
      piece(on, 'fx-crumb', {
        left: box.left + ((column + 0.5) * box.width) / across + 'px',
        top: box.top + ((line + 0.5) * box.height) / 2 + 'px',
      }).animate(
        [
          { translate: '0px 0px', opacity: 0.9, scale: '1', rotate: '0deg' },
          { opacity: 0.8, offset: 0.55 },
          { translate: `${x}px ${y}px`, opacity: 0, scale: '0.3', rotate: `${x * 8}deg` },
        ],
        { duration: CRUMBLE_MS, delay: column * 6, easing: 'ease-out', fill: 'both' },
      )
    }
  setTimeout(() => on.remove(), CRUMBLE_MS + across * 6 + 40)
  watchFrames()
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

/** Sent to the water of a marked control (motion/tide.ts); who takes it cancels it, and marks the success itself. */
export const SPILL = 'nova:spill'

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
  // A push brims over instead of bursting.
  if (anchor.querySelector('.tide')?.dispatchEvent(new CustomEvent(SPILL, { cancelable: true })) === false) return
  const r = anchor.getBoundingClientRect()
  stopEffects()
  const on = (layer = sheet())
  const box = boxOf(anchor)
  const ring = piece(on, 'fx-ring', box)
  if (still()) ring.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: BURST_MS, fill: 'forwards' })
  else {
    ring.animate([{ opacity: 1, scale: '1' }, { opacity: 0, scale: '1.6 2.2' }], { duration: RIPPLE_MS, easing: EASE, fill: 'forwards' })
    const sweep = piece(on, 'fx-sweep', box)
    sweep.append(document.createElement('i'))
    sweep.firstElementChild!.animate([{ translate: '-120% 0' }, { translate: '320% 0' }], {
      duration: RIPPLE_MS,
      easing: EASE_SWEEP,
      fill: 'both',
    })
    for (let i = 0; i < SPARKS; i++)
      spark(on, r).animate(flight(i), {
        duration: BURST_MS,
        easing: 'linear',
        fill: 'forwards',
      })
    watchFrames()
  }
  timer = setTimeout(stopEffects, BURST_MS + 40)
}
