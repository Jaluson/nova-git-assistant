import { alignGlass } from '@/ui/Glass'
import { picturesIn } from '@/motion/enter'
import { EASE, MOTION, reducedMotion } from '@/motion/timing'

/** What is playing on a sidebar. */
const folding = new WeakMap<HTMLElement, { anims: Animation[]; clean: () => void }>()

// The first slide otherwise has to rasterize all the moving glass pictures at once. Give the compositor
// a frame to prepare them when the pointer reaches the toggle, without retaining window-sized layers.
let prepared = false
export function prepareFold() {
  if (prepared || reducedMotion()) return
  requestAnimationFrame(() => {
    const desk = document.querySelector<HTMLElement>('.desk')
    if (prepared || !desk) return
    prepared = true
    const pictures = picturesIn(desk)
    for (const picture of pictures) picture.style.willChange = 'transform'
    requestAnimationFrame(() => {
      for (const picture of pictures) picture.style.willChange = ''
    })
  })
}

/** Taller lists than this are searched for their visible part instead of being walked through. */
const LONG = 60
/** What is this far outside the window can still come into sight on the way. */
const MARGIN = 200
/** Less than this (px) is not seen to move. */
const STILL = 0.5

type Box = { x: number; y: number; w: number; h: number }
type Part = { el: HTMLElement; parent?: Part; old: Box; now: Box; play: Box }

// Narrow diffs change the width and font of the right-aligned gutter. Follow the digits
// themselves so they travel with their line instead of snapping to the new padding.
function bounds(el: Element, text: Range) {
  if (el.classList.contains('ln') && el.firstChild) {
    text.selectNodeContents(el)
    return text.getBoundingClientRect()
  }
  return el.getBoundingClientRect()
}

/** The parts of the page that can be seen, outermost first. */
function partsOf(stage: HTMLElement, text: Range) {
  const parts: Part[] = []
  const { left } = stage.getBoundingClientRect()
  const bottom = innerHeight + MARGIN
  const walk = (el: HTMLElement, parent?: Part) => {
    const kids = el.children
    let from = 0
    if (kids.length > LONG) {
      let to = kids.length
      while (from < to) {
        const mid = (from + to) >> 1
        if (kids[mid]!.getBoundingClientRect().bottom < -MARGIN) from = mid + 1
        else to = mid
      }
    }
    for (let index = from; index < kids.length; index++) {
      const kid = kids[index]!
      // The footer group becomes display:contents at small widths. Its buttons still have boxes.
      // So do the words of both languages (`.bi`) wherever that wrapper is display:contents.
      if (kid instanceof HTMLElement && kid.matches('.ws-form-go, .bi')) {
        walk(kid, parent)
        continue
      }
      const r = bounds(kid, text)
      if (kids.length > LONG && r.top > bottom) break
      if (!r.width || r.top > bottom || r.bottom < -MARGIN) continue
      // The glass has a motion of its own; views out of sight and what floats over the page have none.
      if (kid.matches('.g, .stage-layer:not([data-open]), dialog, [popover]')) continue
      const box = { x: r.left - left, y: r.top, w: r.width, h: r.height }
      const part: Part = { el: kid as HTMLElement, parent, old: box, now: box, play: box }
      parts.push(part)
      if (kid instanceof HTMLElement && kid.tagName !== 'CODE') walk(kid, part)
    }
  }
  walk(stage)
  return parts
}
const hasText = (el: HTMLElement) =>
  el.tagName === 'CODE' || [...el.childNodes].some((n) => (n instanceof Element ? n.matches('.bi') : n.nodeType === Node.TEXT_NODE && n.nodeValue!.trim()))
const mix = (from: number, to: number, at: number) => from + (to - from) * at

/**
 * Slides the sidebar in or out as one sheet, over a picture that stays where it is, and the page beside it along with
 * it. The page is laid out for the old and for the new width once, before anything moves; from then on everything in it
 * travels between its two places without another layout. One cut short goes on from where it had got to.
 */
export function foldSide(nav: HTMLElement, stage: HTMLElement, open: boolean) {
  const distance = nav.getBoundingClientRect().width + parseFloat(getComputedStyle(nav).marginRight)
  const before = folding.get(nav)
  const from = before ? new DOMMatrixReadOnly(getComputedStyle(nav).transform).m41 : open ? -distance : 0
  before?.anims.forEach((a) => a.cancel())
  before?.clean()
  folding.delete(nav)
  if (reducedMotion()) {
    nav.toggleAttribute('data-collapsed', !open)
    return alignGlass()
  }
  prepared = true
  const to = open ? 0 : -distance

  // ---- the two layouts
  // Widening the diff clamps scrollLeft immediately. Measure the actual old viewport before
  // changing the layout, since restoring its width cannot bring back the lost scroll offset.
  const text = document.createRange()
  const parts = partsOf(stage, text)
  const measure = (key: 'now' | 'play') => {
    const { left } = stage.getBoundingClientRect()
    for (const part of parts) {
      const r = bounds(part.el, text)
      part[key] = { x: r.left - left, y: r.top, w: r.width, h: r.height }
    }
  }
  // When the rightmost column is visible, the moving lines can temporarily shorten the
  // scrollable area. Keep its natural extent so Chromium doesn't clamp the offset twice.
  const scrolled = parts.filter(({ el }) => el.matches('.ws-code') && el.scrollLeft > 0)
  for (const { el } of scrolled) {
    const css = getComputedStyle(el)
    el.dataset.foldWidth = String(el.scrollWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight))
  }
  // Text that wraps anew above what is being read must not push it away: its first line stays where it is.
  const holds: { box: HTMLElement; line: HTMLElement; top: number }[] = []
  for (const { el } of parts) {
    if (!el.scrollTop) continue
    const { top } = el.getBoundingClientRect()
    const line = parts.find((p) => p.old.y >= top && el.contains(p.el) && p.el !== el && hasText(p.el))
    if (line) holds.push({ box: el, line: line.el, top: line.old.y })
    el.style.overflowAnchor = 'none'
  }
  const hold = () => {
    for (const { box, line, top } of holds) {
      const off = line.getBoundingClientRect().top - top
      if (Math.abs(off) > STILL) box.scrollTop += off
    }
  }
  nav.toggleAttribute('data-collapsed', !open)
  hold()
  measure('now')
  const rest = holds.map(({ box }) => [box, box.scrollTop] as const)

  // ---- the one it is played in: the wider, as what is cut off a line shows or goes column by column
  const pins: [HTMLElement, string][] = []
  if (open) {
    stage.style.marginLeft = -distance + 'px'
    // What wraps differently does so at once, while everything is moving, and not when it has come to rest.
    for (const { el, old, now } of parts) {
      if (Math.abs(old.h - now.h) <= 2 || !now.w || !(hasText(el) || getComputedStyle(el).flexWrap === 'wrap')) continue
      pins.push([el, el.style.cssText])
      el.style.cssText += `; box-sizing: border-box; flex: none; width: ${now.w}px`
    }
    hold()
    measure('play')
  } else for (const part of parts) part.play = part.now
  alignGlass()

  // ---- from one to the other. 0 is the sidebar gone, 1 is the sidebar in place.
  const start = 1 + from / distance
  const end = 1 + to / distance
  const o: KeyframeAnimationOptions = { duration: open ? MOTION.open : MOTION.shut, easing: EASE, fill: 'both' }
  const slide = (el: HTMLElement, a: number, b: number) => el.animate([{ transform: `translateX(${a}px)` }, { transform: `translateX(${b}px)` }], o)
  // Read styles and geometry before starting any animations. Interleaving these steps can
  // force a style recalculation for every visible line of the diff.
  const effects: [HTMLElement, Keyframe[], KeyframeAnimationOptions][] = []
  /** Moves `el` by what `at` says for each end. Not by `transform`, which many of them use themselves. */
  const move = (el: HTMLElement, at: (q: number) => readonly [number, number], add = false) => {
    const frame = (q: number) => ({ translate: at(q).map((v) => v.toFixed(2) + 'px').join(' ') })
    effects.push([el, [frame(start), frame(end)], add ? { ...o, composite: 'add' } : o])
  }
  for (const p of picturesIn(nav)) move(p, (q) => [distance * (1 - q), 0])
  /** How far each part is from where it is laid out, with what it is in; and the right edge everything in it is cut at. */
  const off = new Map<Part, { by: (q: number) => readonly [number, number]; edge?: Part; gone?: boolean }>()
  const still = () => [0, 0] as const
  for (const part of parts) {
    const { el, parent, old, now, play } = part
    const [wide, narrow] = open ? [old, now] : [now, old]
    const up = parent && off.get(parent)
    const state = { by: up?.by ?? still, edge: up?.edge, gone: up?.gone }
    off.set(part, state)
    if (state.gone || !play.w) continue
    if (!narrow.w) {
      // No room for it beside the sidebar.
      state.gone = true
      effects.push([el, [{ opacity: 1 - start }, { opacity: 1 - end }], o])
      continue
    }
    const by = (q: number) => [mix(wide.x, narrow.x, q) - play.x, mix(wide.y, narrow.y, q) - play.y] as const
    const apart = [0, 1].some((q) => by(q).some((v, i) => Math.abs(v - state.by(q)[i]!) > STILL))
    const resized = Math.abs(wide.w - narrow.w) > STILL || Math.abs(wide.h - narrow.h) > STILL
    const glass = el.matches('[data-glass]')
    if (!apart && !resized && !glass) continue
    const css = getComputedStyle(el)
    if (css.display === 'inline') continue
    if (apart) {
      const outer = state.by
      move(el, (q) => { const [x, y] = by(q), [ox, oy] = outer(q); return [x - ox, y - oy] }, css.translate !== 'none')
      state.by = by
    }
    if (glass) for (const p of picturesIn(el)) move(p, (q) => { const [x, y] = state.by(q); return [-distance * q - x, -y] })
    if (!resized) continue
    const scrolls = css.overflowX !== 'visible'
    const painted = css.backgroundColor !== 'rgba(0, 0, 0, 0)' || css.backgroundImage !== 'none' || parseFloat(css.borderRightWidth) > 0
    if (!glass && !scrolls && !painted) continue
    // Lines end where the box they are in does.
    const flush = state.edge && [[state.edge.old, old], [state.edge.now, now]].every(([a, b]) => b!.x + b!.w >= a!.x + a!.w - 1)
    if (flush && !scrolls && !parseFloat(css.borderTopRightRadius)) continue
    state.edge = part
    const bar = scrolls ? el.offsetWidth - el.clientWidth - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth) : 0
    const cut = (q: number) => ({
      clipPath: `inset(0 ${(play.w - mix(wide.w, narrow.w, q) + bar).toFixed(2)}px ${(play.h - mix(wide.h, narrow.h, q)).toFixed(2)}px 0 round ${css.borderRadius})`,
    })
    effects.push([el, [cut(start), cut(end)], o])
  }
  const anims = [
    slide(nav, from, to),
    slide(stage, start * distance, end * distance),
    ...effects.map(([el, frames, timing]) => el.animate(frames, timing)),
  ]
  nav.style.visibility = 'visible'
  const clean = () => {
    nav.style.visibility = ''
    stage.style.marginLeft = ''
    for (const { el } of scrolled) delete el.dataset.foldWidth
    for (const [el, css] of pins) el.style.cssText = css
    for (const [box, top] of rest) box.scrollTop = top
    // Only once the new layout has been drawn, or the browser would move what is held still.
    requestAnimationFrame(() => requestAnimationFrame(() => { for (const { el } of parts) if (el.style.overflowAnchor) el.style.overflowAnchor = '' }))
  }
  folding.set(nav, { anims, clean })
  anims[0]!.onfinish = () => {
    if (folding.get(nav)?.anims !== anims) return
    folding.delete(nav)
    anims.forEach((a) => a.cancel())
    clean()
    alignGlass()
  }
}
