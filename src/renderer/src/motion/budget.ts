import { reducedMotion } from './timing'

/*
 * Keeps what costs frames (live blur, particles, the trailing light) off while the machine cannot keep up, leaving the
 * static form of every state. Frames are only watched while something is moving: an idle window draws none, except
 * where an ambient effect runs (the heatmap, the history graph, the loops in styles/ambient.css),
 * which asks for a look when it starts and when it is pointed at.
 * While it is off, <html> carries `data-lite`, which the sheets of the floating glass read.
 */

/** A frame longer than this is under 30 a second: seen as a stutter on any display. */
const SLOW_MS = 34
/** Of the frames watched, this share being slow counts against the machine. */
const SHARE = 0.25
/** The first frames after a press also build what it brought in, so they are not judged. */
const SKIP = 2
/** How long one look lasts, in ms: as long as a surface takes to come in and settle. */
const WATCH_MS = 500
/** How long the effects stay off the first time; twice as long each time the machine falls behind again. */
const REST_MS = 60_000

/** Whether frames at these intervals (ms) show a machine that cannot keep up. */
export function struggling(intervals: readonly number[]) {
  const seen = intervals.slice(SKIP)
  const slow = seen.filter((ms) => ms > SLOW_MS).length
  return slow >= 2 && slow / seen.length >= SHARE
}

/** Whether the costly effects are off. */
export const lite = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-lite')
/** Whether movement that only decorates is left out: less motion was asked for, or the machine cannot keep up. */
export const still = () => reducedMotion() || lite()

let watching = false
/** Looks in a row that went badly: one alone may be a read of Git or a garbage collection. */
let strikes = 0
let rest = REST_MS

function off() {
  document.documentElement.setAttribute('data-lite', '')
  // Tried again later: what held the machine up may be over.
  setTimeout(() => document.documentElement.removeAttribute('data-lite'), rest)
  rest *= 2
  strikes = 0
}

/** Watches the frames of the movement that is starting now. */
export function watchFrames() {
  if (watching || lite() || typeof requestAnimationFrame !== 'function' || document.hidden) return
  watching = true
  const intervals: number[] = []
  let last = 0
  let first = 0
  const look = (now: number) => {
    // Out of sight the browser draws rarely on purpose.
    if (document.hidden) return void (watching = false)
    if (last) intervals.push(now - last)
    else first = now
    last = now
    if (now - first < WATCH_MS) return void requestAnimationFrame(look)
    watching = false
    strikes = struggling(intervals) ? strikes + 1 : 0
    if (strikes >= 2) off()
  }
  requestAnimationFrame(look)
}
