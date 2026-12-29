import { watchFrames } from './budget'
import { EASE, EASE_IN, MOTION, reducedMotion } from './timing'

/** The side a view comes from: [1, 0] the right, [-1, 0] the left, [0, 1] below, [0, -1] above. */
export type Side = readonly [x: -1 | 0 | 1, y: -1 | 0 | 1]

/*
 * One thing takes another's place by going through: what is there fades and draws away, and only then does the new one
 * come in, so the two are never on screen together. A view slides from its side while its panels fade, rise and grow
 * into place one after another, the leading one first; a change of tab inside a view does the same with its pieces
 * (swap.ts).
 */

/** How far (px) the view left draws away, and the new one slides in. */
const DRAW = 28
const SLIDE = 44
/** How far (px) a piece rises into place, and the size it grows from. */
const RISE = 16
const SMALL = 0.97
/** The wait (ms) between one piece and the next; after STEPS of them the rest come together. */
const STAGGER = 40
const STEPS = 3
/** What comes in by itself in a view: its sheets, and the line of text over the overview's. */
const PANEL = '[data-glass], .in-summary'
/** A piece grows from its top edge: from its middle a tall one would jump. */
const FROM_TOP = '50% 0'

const playing = new WeakMap<HTMLElement, Animation[]>()

/** Holds what moves inside the stage clear of the sidebar (sideways), or of the toolbar and the status bar. */
function clip(stage: HTMLElement, [, y]: Side, duration: number, fill: FillMode = 'none') {
  const clipPath = y ? 'inset(-2px calc(-1 * var(--gutter)))' : 'inset(-40px calc(-1 * var(--gutter)))'
  return stage.animate([{ clipPath }, { clipPath }], { duration, fill })
}

/** One keyframe: it goes on from wherever the element is, also part-way in. */
const away = (el: Element, keyframe: Keyframe) =>
  el.animate([{ opacity: 0, ...keyframe }], { duration: MOTION.leave, easing: EASE_IN, fill: 'forwards' })

/** Fades out what is about to be replaced. Held until cancelled. */
export const leaveParts = (parts: readonly Element[]) => parts.map((el) => away(el, { translate: '0px -8px' }))

/** Brings the pieces of what has just been drawn in one after another. */
export function arriveParts(parts: readonly Element[]): Animation[] {
  return parts.flatMap((el, i) => {
    const delay = Math.min(i, STEPS) * STAGGER
    return [
      el.animate([{ opacity: 0 }, { opacity: 1 }], { delay, duration: MOTION.view * 0.6, easing: 'ease-out', fill: 'backwards' }),
      el.animate(
        [
          { translate: `0px ${RISE}px`, scale: String(SMALL), transformOrigin: FROM_TOP },
          { translate: '0px 0px', scale: '1', transformOrigin: FROM_TOP },
        ],
        { delay, duration: MOTION.view, easing: EASE, fill: 'backwards' },
      ),
    ]
  })
}

/**
 * Takes `page` out of `stage`, away from the side the next view comes from. The first animation is the one to wait for;
 * all of them hold their end until cancelled. None is started with less motion asked for.
 */
export function leaveView(stage: HTMLElement, page: HTMLElement, from: Side): Animation[] {
  if (reducedMotion()) return []
  watchFrames()
  const [x, y] = from
  const out = away(page, { translate: `${-x * DRAW}px ${-y * DRAW}px`, scale: '0.985' })
  return [out, clip(stage, from, MOTION.leave, 'forwards')]
}

/** Brings `page` into `stage` after the view before it has left. */
export function arriveView(stage: HTMLElement, page: HTMLElement, from: Side) {
  playing.get(stage)?.forEach((a) => a.cancel())
  if (reducedMotion()) return
  watchFrames()
  const [x, y] = from
  const panels = [...page.querySelectorAll<HTMLElement>(PANEL)]
    .filter((el) => {
      const outer = el.parentElement!.closest('[data-glass]')
      return (!outer || !page.contains(outer)) && el.checkVisibility({ visibilityProperty: true })
    })
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .sort((a, b) => x * (a.box.left - b.box.left) || a.box.top - b.box.top)
  playing.set(stage, [
    page.animate([{ translate: `${x * SLIDE}px ${y * SLIDE}px` }, { translate: '0px 0px' }], {
      duration: MOTION.view,
      easing: EASE,
    }),
    clip(stage, from, MOTION.view + STEPS * STAGGER),
    ...arriveParts(panels.map((p) => p.el)),
  ])
}
