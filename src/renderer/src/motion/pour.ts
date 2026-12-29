import { EASE_GROW, reducedMotion } from './timing'

/*
 * A card whose time is up draws itself into a drop, which runs to where it is kept from then on and sinks into it.
 * A filter over the whole layer blurs and re-sharpens what is in it, so drops that come near flow into one.
 */
const GATHER = 260
const FLIGHT = 620
const SINK = 280
/** The drop and the two that trail it: size, and how far behind it starts. */
const DROPS = [
  [24, 0],
  [15, 55],
  [9, 105],
] as const

type Point = { x: number; y: number }

function goo() {
  if (document.getElementById('fx-goo')) return
  const holder = document.createElement('div')
  holder.setAttribute('aria-hidden', 'true')
  holder.innerHTML =
    '<svg width="0" height="0" style="position:fixed;width:0;height:0"><filter id="fx-goo" color-interpolation-filters="sRGB">' +
    '<feGaussianBlur in="SourceGraphic" stdDeviation="6"/>' +
    '<feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8"/></filter></svg>'
  document.body.append(holder.firstElementChild!)
}

/** The way there bows upwards, as something thrown does. Each frame is turned along the way and drawn out by its speed. */
function path(from: Point, to: Point, size: number): Keyframe[] {
  const bend = { x: from.x + (to.x - from.x) * 0.4, y: Math.max(8, Math.min(from.y, to.y) - 70) }
  const at = (t: number) => ({
    x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * bend.x + t * t * to.x,
    y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * bend.y + t * t * to.y,
  })
  const STEPS = 18
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const k = i / STEPS
    // Slow to let go, quick to arrive.
    const t = k * k * (2.2 - 1.2 * k)
    const p = at(t)
    const next = at(Math.min(1, t + 0.01))
    const last = at(Math.max(0, t - 0.01))
    const angle = Math.atan2(next.y - last.y, next.x - last.x)
    const stretch = 1 + 0.55 * Math.sin(Math.PI * k)
    return {
      transform: `translate(${p.x - size / 2}px, ${p.y - size / 2}px) rotate(${angle}rad) scale(${stretch}, ${1 / Math.sqrt(stretch)})`,
    }
  })
}

/** Carries what stood in `from` to `to`, then says so. With less motion, or nowhere to go, it says so at once. */
export function pour(from: DOMRect, to: Point | undefined, done: () => void) {
  if (!to || !from.width || reducedMotion() || typeof document.body.animate !== 'function') return done()
  goo()
  const layer = document.createElement('div')
  layer.className = 'fx-pour'
  layer.setAttribute('aria-hidden', 'true')
  const start = { x: from.left + from.width / 2, y: from.top + from.height / 2 }
  const piece = (size: number) => {
    const el = layer.appendChild(document.createElement('i'))
    el.style.width = el.style.height = size + 'px'
    return el
  }
  // The card gathers itself in to its middle.
  const card = layer.appendChild(document.createElement('i'))
  card.animate(
    [
      { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', borderRadius: '12px', opacity: 0.35 },
      { left: start.x - 12 + 'px', top: start.y - 12 + 'px', width: '24px', height: '24px', borderRadius: '12px', opacity: 1 },
    ],
    { duration: GATHER, easing: EASE_GROW, fill: 'forwards' },
  )
  card.animate([{ visibility: 'visible' }, { visibility: 'hidden' }], { delay: GATHER, duration: 1, fill: 'forwards' })
  for (const [size, lag] of DROPS) {
    const drop = piece(size)
    drop.animate(path(start, to, size), { delay: GATHER + lag, duration: FLIGHT, fill: 'forwards' })
    drop.animate([{ visibility: 'hidden' }, { visibility: 'visible' }], { delay: GATHER + lag, duration: 1, fill: 'both' })
    // Shrinks where it landed: within the same transform, as a `scale` of its own would drag it back towards the corner.
    const landed = `translate(${to.x - size / 2}px, ${to.y - size / 2}px)`
    drop.animate([{ transform: landed + ' scale(1)' }, { transform: landed + ' scale(0)' }], {
      delay: GATHER + lag + FLIGHT,
      duration: SINK,
      easing: EASE_GROW,
      fill: 'forwards',
    })
  }
  // A small pool wells up where the drop lands, takes it in and closes over it.
  const pool = piece(22)
  pool.style.left = to.x - 11 + 'px'
  pool.style.top = to.y - 11 + 'px'
  pool.animate(
    [{ scale: '0' }, { scale: '1', offset: 0.4 }, { scale: '1.45', offset: 0.68 }, { scale: '0' }],
    { delay: GATHER + FLIGHT - 200, duration: SINK + 260, easing: 'ease-in-out', fill: 'both' },
  )
  document.body.append(layer)
  // By the clock, not by the animations: a window out of sight runs none.
  setTimeout(done, GATHER + FLIGHT + SINK / 2)
  setTimeout(() => layer.remove(), GATHER + FLIGHT + SINK + 200)
}
