import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { watchFrames } from './budget'
import { ghostOf } from './ghost'
import { transformOnto, triggerRect } from './morph'
import { SPRING_EASE } from './spring'
import { useOnHide } from './Stage'
import { EASE, EASE_GROW, EASE_SWEEP, MOTION, reducedMotion } from './timing'

/** What is playing on each surface that came in, so that it can leave from wherever that had got to. */
const playing = new WeakMap<Element, Animation[]>()

const FADE: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }]
/** How far (px) the pointer may stray from what was pressed and still count as resting on it. */
const REST = 4
/**
 * A surface growing out of what was pressed lies over it on the way, and would take the pointer from it: the hover lost
 * and found again, so tools tuck away and surface again and the hint shows anew. So it lets the pointer through
 * (`data-entering`, ui/Glass) until it is in, or until the pointer sets off from there, which is on the way to it.
 */
function letThrough(el: HTMLElement, growing: Animation, origin: DOMRect) {
  const done = () => {
    delete el.dataset.entering
    removeEventListener('pointermove', move, true)
  }
  const move = ({ clientX: x, clientY: y }: PointerEvent) => {
    if (x < origin.left - REST || x > origin.right + REST || y < origin.top - REST || y > origin.bottom + REST) {
      done()
      // This very move went to what lies beneath, and may be the last one: the entry it came to must light up all the same.
      const entry = document.elementFromPoint(x, y)?.closest<HTMLElement>('[role=menuitem]')
      if (entry && el.contains(entry)) entry.focus({ preventScroll: true })
    }
  }
  el.dataset.entering = ''
  addEventListener('pointermove', move, true)
  void growing.finished.then(done, done)
}
/** The moves of a stretch that go by its curve: the box, and the arrow of its head. */
const shaping = new WeakMap<Element, Animation[]>()
/** EASE_GROW mirrored: played backwards, on the way out, it is the very curve of the way in. */
const FOLD_EASE = 'cubic-bezier(0.9, 0, 0.6, 1)'
/** When (ms) the edge of the growing box comes to its first entry, and how much later to its last. */
const REACH = { first: 50, last: 200 }
/** The stretch is over (unless it is on its way out): the glass may be fitted to its size again (ui/Glass). */
const settle = (el: HTMLElement) => {
  if (!('leaving' in el.dataset)) delete el.dataset.morphing
}
/**
 * Grows a surface out of the control at `origin`, whose double is its `.popup-head`: its width and height go from that
 * box to its own, to the right and downwards, and the corner radius with them, while the head lies still. Played
 * backwards, it shrinks back into the box. It is the box that changes, not a clip or a scale: a clip-path here would
 * make the glass a backdrop root, which blurs nothing, and a scale would squeeze what is in it. The box is the first of
 * what it returns.
 */
function stretch(el: HTMLElement, origin: DOMRect): Animation[] {
  const step: KeyframeAnimationOptions = { duration: MOTION.grow, easing: EASE_GROW, fill: 'backwards' }
  const to = el.getBoundingClientRect()
  const w = el.offsetWidth
  const h = el.offsetHeight
  // The menu starts a little left of the control and above it. That much is taken on the other sides as well, so the box
  // begins evenly around it, and only its size changes: whatever moved against it could be a frame apart from it.
  const beside = Math.max(0, origin.left - to.left)
  const above = Math.max(0, origin.top - to.top)
  const ow = Math.min(origin.width + 2 * beside, w)
  const oh = Math.min(origin.height + 2 * above, h)
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
  const arrow = el.querySelector(':scope > .popup-head > * > svg:last-child')
  const list = el.querySelector<HTMLElement>(':scope > .popup-items')
  // Read before anything plays: how wide its entries are in the end, and how far down each is, from 0 to 1.
  const rows = list
    ? [...list.querySelectorAll<HTMLElement>(':scope > :not(.shared-indicator)')].map((row) => ({
        row,
        width: row.offsetWidth,
        down: Math.min(1, row.offsetTop / list.clientHeight),
      }))
    : []
  const box = (bw: number, bh: number, r: number): Keyframe => ({
    width: bw + 'px',
    height: bh + 'px',
    minWidth: '0px',
    minHeight: '0px',
    borderRadius: r + 'px',
  })
  const steps = [el.animate([box(ow, oh, Math.min(radius, oh / 2)), box(w, h, radius)], step)]
  // Turns over as the surface opens; at rest it stays so (frame.css).
  if (arrow) steps.push(arrow.animate([{ rotate: '0deg' }, { rotate: '180deg' }], step))
  const rest: Animation[] = []
  // The same for the whole of the way, there and back.
  const hold = (on: Element, frame: Keyframe) => rest.push(on.animate([frame, frame], { ...step, easing: 'linear' }))
  if (list) {
    // Cut off by the box as it grows, not laid out anew at each width, and without a scrollbar while it is short.
    hold(list, { overflow: 'hidden' })
    const shown = (on: Element, delay: number) =>
      rest.push(on.animate(FADE, { delay, duration: MOTION.base, easing: 'linear', fill: 'backwards' }))
    shown(list, REACH.first)
    // The entries lie still, and each comes to light as the edge of the box gets to it: one movement, not one per row.
    for (const { row, width, down } of rows) {
      hold(row, { minWidth: width + 'px' })
      shown(row, REACH.first + down * REACH.last)
    }
  }
  // The glass is there early on the way in, and so goes last on the way out, once it lies on the control.
  const early: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }]
  const glass = el.querySelector(':scope > .fg')
  if (glass) rest.push(glass.animate(early, { ...step, easing: 'linear' }))
  rest.push(el.animate(early, { ...step, easing: 'linear', pseudoElement: '::before' }))
  // Its shadow comes up over the whole of the growth.
  rest.push(el.animate(FADE, { ...step, easing: 'ease-in-out', pseudoElement: '::after' }))
  shaping.set(el, steps)
  el.dataset.morphing = ''
  void steps[0]!.finished.then(() => settle(el), () => {})
  return [...steps, ...rest]
}
/** Ends whatever plays on a surface at once: it is about to be used for something else, in another place. */
export function cut(el: HTMLElement) {
  for (const a of playing.get(el) ?? []) a.cancel()
  for (const a of el.getAnimations({ subtree: true })) if (a.playbackRate < 0) a.cancel()
  playing.delete(el)
  shaping.delete(el)
  delete el.dataset.leaving
  delete el.dataset.morphing
}

/**
 * Brings a floating surface in. The surface itself only moves, while its parts fade: an opacity on the whole would
 * switch off the live blur of its glass until the end. It grows out of `origin` (what was pressed to open it);
 * without one it starts at the transform `from`. With `grown`, it is that control itself that becomes the surface.
 */
export function appear(el: HTMLElement, from: string, ms: number, origin?: DOMRect, grown = false) {
  const calm = reducedMotion()
  const morph = !calm && !!origin
  watchFrames()
  let anims: Animation[]
  if (morph && grown) anims = stretch(el, origin)
  else {
    shaping.delete(el)
    const opt: KeyframeAnimationOptions = {
      duration: calm ? MOTION.fast : morph ? MOTION.spring : ms,
      easing: morph ? SPRING_EASE : EASE,
      fill: 'backwards',
    }
    const start = morph ? transformOnto(el, origin) : from
    anims = calm ? [] : [el.animate([{ transform: start }, { transform: 'none' }], opt)]
    for (const kid of el.children) {
      // The words come once the shape is near its own, or they would be seen squeezed; the glass shows the shape.
      const late = morph && !kid.classList.contains('fg')
      anims.push(kid.animate(late ? [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }] : FADE, opt))
    }
    for (const pseudoElement of ['::before', '::after']) anims.push(el.animate(FADE, { ...opt, pseudoElement }))
  }
  playing.set(el, anims)
  if (morph) letThrough(el, anims[0]!, origin)
  const sheen = el.querySelector<HTMLElement>(':scope > .fg > .fg-sheen > i')
  // A control that grows is one movement: no light crosses it on top of that.
  if (sheen && !calm && !grown)
    sheen.animate([{ transform: 'translateX(-140%) rotate(14deg)' }, { transform: 'translateX(320%) rotate(14deg)' }], {
      duration: 620,
      delay: 60,
      easing: EASE_SWEEP,
    })
}
/** Plays the way in backwards, faster, from where it is. Resolves once the surface is out of sight. */
export function disappear(el: HTMLElement): Promise<unknown> {
  el.dataset.leaving = ''
  const came = playing.get(el)
  playing.delete(el)
  if (!came) return Promise.resolve()
  const steps = shaping.get(el)
  const out = steps ? MOTION.fold : MOTION.exit
  if (steps) {
    el.dataset.morphing = ''
    // Only from the end of the way, where every curve is in the same place: one cut short turns around on its own.
    if (steps.every((a) => a.playState === 'finished')) for (const a of steps) a.effect?.updateTiming({ easing: FOLD_EASE })
  }
  for (const a of came) {
    a.effect?.updateTiming({ fill: 'both' })
    // With its delay, which is gone through as well: whatever is slowest says when the surface is out of sight.
    a.updatePlaybackRate(-Math.max(1, Number(a.effect?.getComputedTiming().endTime) / out))
    if (a.playState === 'finished') a.play()
  }
  // An animation only ends when a frame is drawn. Without one (the window hidden, the graphics card busy) the surface
  // still has to go, and what waits for it, such as the action of a dialog, still has to run.
  const late = new Promise((done) => setTimeout(done, out * 2))
  return Promise.race([Promise.allSettled(came.map((a) => a.finished)), late])
}
/** Turns an exit that is under way around, for a surface asked for again before it was gone. False when there was none. */
export function stay(el: HTMLElement) {
  delete el.dataset.leaving
  const back = el.getAnimations({ subtree: true }).filter((a) => a.playbackRate < 0)
  for (const a of back) {
    // Lets go once it is in, as an entrance does; only an exit has to hold its end.
    a.effect?.updateTiming({ fill: 'backwards' })
    a.updatePlaybackRate(1)
  }
  if (back.length) playing.set(el, back)
  if (shaping.has(el)) void Promise.allSettled(back.map((a) => a.finished)).then(() => settle(el))
  return back.length > 0
}

/**
 * For a surface drawn while `open` is set: says whether to draw it, which it still does while the surface plays out.
 * Opened again in the middle of that, it turns around where it is.
 */
export function useLinger(ref: RefObject<HTMLElement | null>, open: boolean, from: string, ms: number = MOTION.base) {
  const [drawn, setDrawn] = useState(open)
  if (open && !drawn) setDrawn(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !drawn) return
    if (open) {
      if (!stay(el)) appear(el, from, ms, triggerRect())
      return
    }
    let live = true
    void disappear(el).then(() => live && setDrawn(false))
    return () => {
      live = false
    }
  }, [open, drawn, ref, from, ms])
  return drawn
}

/**
 * For a small card that comes and goes with the pointer (`.float[data-fade]`, ui/Glass): `value` says what it shows,
 * undefined for none, and keeps its identity from one render to the next. Hands back what to draw: the last value stays
 * while the card fades out, marked `data-leaving`. It goes at once when the view is put out of sight. Unlike
 * useLinger, the fade also takes what was put into the card after it came in.
 */
export function useFadeAway<T>(value: T | undefined): { shown: T | undefined; leaving: boolean } {
  const [held, setHeld] = useState(value)
  if (value !== undefined && value !== held) setHeld(() => value)
  const leaving = value === undefined && held !== undefined
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setHeld(undefined), MOTION.exit)
    return () => clearTimeout(timer)
  }, [leaving])
  useOnHide(() => setHeld(undefined))
  return { shown: value ?? held, leaving }
}

/**
 * Ref of a `.float[data-fade]` card keyed by what it shows: when the next one takes its place, a copy of it sinks where
 * it was while that one surfaces.
 */
export function sinkReplaced(el: HTMLElement | null) {
  if (!el) return
  return () => {
    const parent = el.parentElement
    // One that has faded away has had its way out.
    if (!parent || el.dataset.leaving) return
    queueMicrotask(() => {
      // Still on the page: only out of sight. Gone with all that is around it: nothing to show.
      if (el.isConnected || !parent.isConnected) return
      const ghost = ghostOf(el)
      ghost.dataset.leaving = 'true'
      parent.append(ghost)
      setTimeout(() => ghost.remove(), MOTION.exit)
    })
  }
}

/**
 * Entrance and exit of a floating surface, which grows out of what opened it unless `morph` is false (a notice
 * nothing was pressed for). It comes in when it mounts; `leave(then)` plays it out and then runs `then`.
 * The first call wins, so a click that also dismisses the surface cannot close it twice.
 */
export function usePresence(ref: RefObject<HTMLElement | null>, from: string, ms: number = MOTION.base, morph = true) {
  const leaving = useRef(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (el) appear(el, from, ms, morph ? triggerRect() : undefined)
  }, [ref, from, ms, morph])
  return useCallback(
    (then: () => void) => {
      if (leaving.current) return
      leaving.current = true
      const el = ref.current
      if (!el) return then()
      void disappear(el).then(then)
    },
    [ref],
  )
}
