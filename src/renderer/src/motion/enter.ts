import { watchFrames } from './budget'
import { EASE, MOTION, reducedMotion } from './timing'

/** The pictures in the glass (ui/Glass) inside `el`: they stay put while the glass itself moves. */
export const picturesIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.g-pic, .g-rim > i')]

/** How far (px) a view travels as it comes in. */
const TRAVEL = 28
const playing = new WeakMap<HTMLElement, Animation[]>()

/** The side a view comes from: [1, 0] the right, [-1, 0] the left, [0, 1] below, [0, -1] above. */
export type Side = readonly [x: -1 | 0 | 1, y: -1 | 0 | 1]

/**
 * Brings `page`, the view that has just taken another's place inside `stage`, the last bit of its way, from the side it
 * lies on as seen from the one before. Nothing fades, as glass on its way to opaque shows the window through; the
 * pictures in the glass stay where they are while its sheets move.
 */
export function enterView(stage: HTMLElement, page: HTMLElement, from: Side) {
  playing.get(stage)?.forEach((a) => a.cancel())
  if (reducedMotion()) return
  watchFrames()
  const [x, y] = [from[0] * TRAVEL, from[1] * TRAVEL]
  const o: KeyframeAnimationOptions = { duration: MOTION.page, easing: EASE }
  const slide = (el: HTMLElement, sign: 1 | -1) => el.animate([{ translate: `${sign * x}px ${sign * y}px` }, { translate: '0px 0px' }], o)
  const anims = [slide(page, 1), ...picturesIn(page).map((p) => slide(p, -1))]
  // On the way it must not lie over the sidebar or the toolbar. Only for as long as it moves, or panel shadows would
  // stay cut.
  if (x || y < 0) {
    const clipPath = y < 0 ? 'inset(0 calc(-1 * var(--gutter)) -40px)' : 'inset(-40px calc(-1 * var(--gutter)))'
    anims.push(stage.animate([{ clipPath }, { clipPath }], o))
  }
  playing.set(stage, anims)
}
