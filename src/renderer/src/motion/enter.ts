import { EASE, MOTION, reducedMotion } from './timing'

/** The pictures in the glass (ui/Glass) inside `el`: they stay put while the glass itself moves. */
export const picturesIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.g-pic, .g-rim > i')]

/** How far (px) a view travels as it comes in. */
const TRAVEL = 28
const playing = new WeakMap<HTMLElement, Animation[]>()

/**
 * Brings `page`, the view that has just taken another's place inside `stage`, the last bit of its way: from the right
 * (1) or the left (-1) when it has a place beside the other, from below (0) when it does not. Nothing fades, as glass
 * on its way to opaque shows the window through; the pictures in the glass stay where they are while its sheets move.
 */
export function enterView(stage: HTMLElement, page: HTMLElement, from: -1 | 0 | 1) {
  playing.get(stage)?.forEach((a) => a.cancel())
  if (reducedMotion()) return
  const [x, y] = from ? [from * TRAVEL, 0] : [0, TRAVEL]
  const o: KeyframeAnimationOptions = { duration: MOTION.page, easing: EASE }
  const slide = (el: HTMLElement, sign: 1 | -1) => el.animate([{ translate: `${sign * x}px ${sign * y}px` }, { translate: '0px 0px' }], o)
  const anims = [slide(page, 1), ...picturesIn(page).map((p) => slide(p, -1))]
  // On the way it must not lie over the sidebar. Only for as long as it moves, or panel shadows would stay cut.
  if (x) {
    const clipPath = 'inset(-40px calc(-1 * var(--gutter)))'
    anims.push(stage.animate([{ clipPath }, { clipPath }], o))
  }
  playing.set(stage, anims)
}
