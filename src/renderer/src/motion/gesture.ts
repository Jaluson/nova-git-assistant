import { watchFrames } from './budget'
import { SPRING_EASE } from './spring'
import { MOTION, reducedMotion } from './timing'

/*
 * The physics of dragging by hand: the speed a thing is let go at, where it would coast to, how it resists past its
 * limit, and the places that draw it in.
 */

/** Only the last stretch of a drag says how fast it was let go (ms). */
const RECENT = 80

type Sample = { clientX: number; timeStamp: number }

/**
 * Follows a pointer to tell the speed (px/s, rightwards) it moves at: `start` when pressed, `add` as it moves. One that
 * rested before letting go has none.
 */
export function tracker() {
  let samples: Sample[] = []
  const add = ({ clientX, timeStamp }: Sample) => {
    // One sample older than the stretch is kept, or a slow drag would be left with a single one.
    while (samples.length > 1 && timeStamp - samples[1]!.timeStamp > RECENT) samples.shift()
    samples.push({ clientX, timeStamp })
  }
  return {
    add,
    start(e: Sample) {
      samples = []
      add(e)
      // What is dragged moves from here on.
      watchFrames()
    },
    velocity(t: number) {
      const last = samples.at(-1)
      const first = samples[0]
      if (!last || !first || t - last.timeStamp > RECENT || last.timeStamp - first.timeStamp < 1) return 0
      return ((last.clientX - first.clientX) * 1000) / (last.timeStamp - first.timeStamp)
    },
  }
}

/** A drag let go leftwards this fast (px/s) was thrown. */
const THROWN = 900
/** Whether a pane let go at `speed`, with the hand at width `at` (under `near`), was thrown shut. */
export const thrownShut = (speed: number, at: number, near: number) => speed < -THROWN && at < near

/** `value` within `min` and `max`; past them it gives way less the further it is pulled, by `reach` at most. */
export function elastic(value: number, min: number, max: number, reach = 24) {
  const over = value < min ? value - min : value > max ? value - max : 0
  return value - over + Math.sign(over) * reach * (1 - Math.exp(-Math.abs(over) / (reach * 2)))
}

/** The detent within `pull` of `value`, which draws it in; else the value itself. */
export const magnet = (value: number, detents: readonly number[], pull = 8) =>
  detents.find((d) => Math.abs(value - d) <= pull) ?? value

/** Lets a box that was dragged past its limit spring back from the size it was let go at. */
export function springBack(el: Element, from: number, to: number) {
  if (reducedMotion() || Math.abs(from - to) < 1 || typeof el.animate !== 'function') return
  el.animate([{ width: from + 'px' }, { width: to + 'px' }], { duration: MOTION.spring, easing: SPRING_EASE })
}
