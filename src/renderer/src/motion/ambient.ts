import { asleep, drowsy, DROWSY_GAP, WAKE } from './asleep'
import { still, watchFrames } from './budget'

/* What the ambient effects drawn by script share (the heatmap's swell, the history graph's pulse). The calm around the
   pointer is the heatmap's: everything else speeds up under it (hasten.ts). */

/** Less motion, frames being lost, or idle motion turned off in settings: nothing moves on its own. */
export const calmed = () => still() || document.documentElement.hasAttribute('data-calm')

/**
 * Runs `draw` frame after frame, at most once every `gap()` ms, with the seconds since the last one. With less motion,
 * while frames are being lost, or with idle motion turned off in settings (`data-calm`), `rest` takes the effect away,
 * and it is looked at again a second later. Out of sight the last picture stays and no frames are asked for, and
 * without the focus they are asked for less often (motion/asleep.ts). Returns the way to stop, which rests it too.
 */
export function ambientLoop(draw: (passed: number, now: number) => void, rest: () => void, gap: () => number) {
  let frame = 0
  let later: ReturnType<typeof setTimeout> | undefined
  let drawn = 0
  const wake = () => (frame = requestAnimationFrame(tick))
  const tick = (now: number) => {
    if (asleep()) return addEventListener(WAKE, wake, { once: true })
    if (calmed()) {
      rest()
      later = setTimeout(wake, 1000)
      return
    }
    if (drowsy()) later = setTimeout(wake, DROWSY_GAP)
    else frame = requestAnimationFrame(tick)
    if (now - drawn < gap()) return
    const passed = Math.min(0.1, (now - drawn) / 1000)
    drawn = now
    draw(passed, now)
  }
  watchFrames()
  frame = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(later)
    removeEventListener(WAKE, wake)
    rest()
  }
}

/**
 * The calm that sets in around what is pointed at and travels with it: its middle, how far it has set in (0 to 1), and
 * how still that makes a thing `far` px from the middle when the calm reaches `reach` px.
 */
export function pointerCalm(reach: number) {
  const calm = {
    x: 0,
    y: 0,
    force: 0,
    /** `at` is where the pointed thing is, undefined when there is none; `passed` is in seconds. */
    follow(at: { x: number; y: number } | undefined, passed: number) {
      if (at) {
        // It sets in where the pointer came.
        if (calm.force < 0.05) {
          Object.assign(calm, at)
          watchFrames()
        }
        const trail = 1 - Math.exp(-passed * 14)
        calm.x += (at.x - calm.x) * trail
        calm.y += (at.y - calm.y) * trail
      }
      calm.force += ((at ? 1 : 0) - calm.force) * (1 - Math.exp(-passed * 7))
    },
    hush: (far: number) => calm.force * Math.exp(-((far / reach) ** 2)),
  }
  return calm
}
