import { alignGlass, picturesIn } from '@/ui/Glass'
import { EASE, MOTION, reducedMotion } from '@/motion/timing'

/** What is playing on a sidebar. */
const folding = new WeakMap<HTMLElement, { anims: Animation[]; clean: () => void }>()
/**
 * Slides the sidebar in or out as one sheet, over a picture that stays where it is, and the page beside it along with
 * it. Called once the new layout is in place, so nothing is laid out while it moves; one cut short goes on from where
 * it had got to.
 */
export function foldSide(nav: HTMLElement, stage: HTMLElement, open: boolean) {
  const away = -(nav.offsetWidth + (parseFloat(getComputedStyle(nav).marginRight) || 0))
  const before = folding.get(nav)
  const from = before ? new DOMMatrixReadOnly(getComputedStyle(nav).transform).m41 : open ? away : 0
  before?.anims.forEach((a) => a.cancel())
  before?.clean()
  folding.delete(nav)
  alignGlass()
  if (reducedMotion()) return
  const to = open ? 0 : away
  /** How far the page is from its new place. */
  const shift = open ? from : from - away
  const o: KeyframeAnimationOptions = { duration: open ? MOTION.open : MOTION.shut, easing: EASE }
  const slide = (el: HTMLElement, a: number, b: number) => el.animate([{ transform: `translateX(${a}px)` }, { transform: `translateX(${b}px)` }], o)
  const right = stage.getBoundingClientRect().right
  // Pages kept behind the one on screen have nothing to show.
  const page = stage.querySelector<HTMLElement>(':scope > .stage-layer[data-open]') ?? stage
  // The far edge of the glass at the right stays at the edge of the window while what is on it travels.
  const ends = [...page.querySelectorAll<HTMLElement>('[data-glass] > .g')].filter((g) => {
    const r = g.getBoundingClientRect()
    return r.width && r.right > right - 4
  })
  const anims = [slide(nav, from, to), slide(stage, shift, 0), ...picturesIn(nav).map((p) => slide(p, -from, -to)), ...picturesIn(page).map((p) => slide(p, -shift, 0))]
  nav.style.visibility = 'visible'
  for (const g of ends) {
    const clip = (x: number) => ({ clipPath: `inset(0 ${x}px 0 0 round 13px)` })
    g.style.right = Math.min(shift, 0) + 'px'
    anims.push(g.animate([clip(Math.max(shift, 0)), clip(Math.max(-shift, 0))], o))
  }
  const clean = () => {
    nav.style.visibility = ''
    for (const g of ends) g.style.right = ''
  }
  folding.set(nav, { anims, clean })
  anims[0]!.onfinish = () => {
    if (folding.get(nav)?.anims !== anims) return
    folding.delete(nav)
    clean()
    alignGlass()
  }
}
