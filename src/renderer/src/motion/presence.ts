import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { watchFrames } from './budget'
import { ghostOf } from './ghost'
import { layoutBox, transformOnto, triggerRect } from './morph'
import { SPRING_EASE } from './spring'
import { useOnHide } from './Stage'
import { EASE, EASE_GROW, MOTION, reducedMotion } from './timing'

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
      const entry = document.elementFromPoint(x, y)?.closest<HTMLElement>('[role=menuitem], [role=option]')
      if (entry && el.contains(entry)) entry.focus({ preventScroll: true })
    }
  }
  el.dataset.entering = ''
  addEventListener('pointermove', move, true)
  void growing.finished.then(done, done)
}
/**
 * What a surface grows out of. With a `control` it is that control, grown: it takes its time (MOTION.grow) and draws back
 * into it. Without one it is a point, or the entry a submenu hangs from, and the growth is the quicker one.
 */
export type Source = { control?: Element }
/** A stretch: the moves that go by its curve (the box, and the arrow of its head), and what it came out of. */
type Shape = { steps: Animation[]; origin: DOMRect; control?: Element; out: number }
const shaping = new WeakMap<Element, Shape>()
/** A surface that left by fading where it was, since what it came out of is gone: the fade, and what was playing. */
const faded = new WeakMap<Element, { fades: Animation[]; came: Animation[] }>()
/** EASE_GROW mirrored: played backwards, on the way out, it is the very curve of the way in. */
const FOLD_EASE = 'cubic-bezier(0.9, 0, 0.6, 1)'
/** When (ms of MOTION.grow) the edge of the growing box comes to its first entry, and how much later to its last. */
const REACH = { first: 50, last: 200 }
/** How small a surface that comes out of a point starts: this much of its width, and this high (px). */
const SEED = { width: 0.5, height: 28 }
/**
 * How much longer (ms) the entries are held than the box takes to grow. Ends due together can fall a frame apart, and
 * let go while the box is a fraction short, the list shows a scrollbar for that frame, which wraps the words.
 */
const OUTLAST = 100
/** How far (px) what a surface came out of may have moved and still be drawn back into. */
const HOME = 4
/** The stretch is over (unless it is on its way out): the glass may be fitted to its size again (ui/Glass). */
const settle = (el: HTMLElement) => {
  if (!('leaving' in el.dataset)) delete el.dataset.morphing
}
/**
 * The width and height of an element to the fraction, untouched by transforms: `offsetWidth` rounds to whole pixels,
 * and what is held a hair narrower than its words wraps them. Rounded up to the 1/64 px that layout counts in, since
 * the style gives three decimals, which layout would cut down to the step below.
 */
function sizeOf(el: Element) {
  const style = getComputedStyle(el)
  const up = (length: string) => Math.ceil(parseFloat(length) * 64) / 64
  return { width: up(style.width), height: up(style.height) }
}
/**
 * The box of a surface as it starts and as it ends. It grows away from the corner it is anchored at (`data-grow-left`,
 * `data-grow-up`, ui/Grow), and starts evenly around `origin`: what it lies beyond that on the anchored side is taken on
 * the other side as well, so only its size changes and nothing in it has to move against it.
 */
function boxes(el: HTMLElement, origin: DOMRect, control: Element | undefined): Keyframe[] {
  const to = el.getBoundingClientRect()
  const { width: w, height: h } = sizeOf(el)
  const beside = Math.max(0, 'growLeft' in el.dataset ? to.right - origin.right : origin.left - to.left)
  const above = Math.max(0, 'growUp' in el.dataset ? to.bottom - origin.bottom : origin.top - to.top)
  let ow = origin.width + 2 * beside
  let oh = origin.height + 2 * above
  if (!control) {
    ow = Math.max(ow, w * SEED.width)
    oh = Math.max(oh, SEED.height)
  }
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
  const box = (bw: number, bh: number, r: number): Keyframe => ({
    width: bw + 'px',
    height: bh + 'px',
    minWidth: '0px',
    minHeight: '0px',
    borderRadius: r + 'px',
  })
  return [box(Math.min(ow, w), Math.min(oh, h), Math.min(radius, Math.min(oh, h) / 2)), box(w, h, radius)]
}
/**
 * Grows a surface out of `origin`: its width and height go from that box to its own, and the corner radius with them,
 * while its head (`data-grow-head`, the control's double) lies still. Played backwards, it shrinks back into the box.
 * It is the box that changes, not a clip or a scale: a clip-path here would make the glass a backdrop root, which blurs
 * nothing, and a scale would squeeze what is in it. The first of what it returns is the box.
 */
function stretch(el: HTMLElement, origin: DOMRect, control: Element | undefined): Animation[] {
  const duration = control ? MOTION.grow : MOTION.spring
  const pace = duration / MOTION.grow
  const step: KeyframeAnimationOptions = { duration, easing: EASE_GROW, fill: 'backwards' }
  const body = el.querySelector<HTMLElement>(':scope > [data-grow-body]')
  // Read before anything plays: what size its entries are in the end, and how far from the anchored edge, from 0 to 1.
  const up = 'growUp' in el.dataset
  const rows = body
    ? [...body.querySelectorAll<HTMLElement>(':scope > :not(.shared-indicator)')].map((row) => {
        const down = row.offsetTop / (body.clientHeight || 1)
        const far = up ? 1 - down - row.offsetHeight / (body.clientHeight || 1) : down
        return { row, ...sizeOf(row), far: Math.max(0, Math.min(1, far)) }
      })
    : []
  const short = !!body && body.scrollHeight <= body.clientHeight + 1
  const steps = [el.animate(boxes(el, origin, control), step)]
  // Turns over as the surface opens; at rest it stays so (ui/Grow).
  const arrow = el.querySelector(':scope > [data-grow-head] [data-grow-arrow]')
  if (arrow) steps.push(arrow.animate([{ rotate: '0deg' }, { rotate: '180deg' }], step))
  const rest: Animation[] = []
  // The same for the whole of the way, there and back.
  const hold = (on: Element, frame: Keyframe) =>
    rest.push(on.animate([frame, frame], { ...step, duration: duration + OUTLAST, easing: 'linear' }))
  const shown = (on: Element, delay: number) =>
    rest.push(on.animate(FADE, { delay: delay * pace, duration: MOTION.base * pace, easing: 'linear', fill: 'backwards' }))
  if (body) {
    // Cut off by the box as it grows, not laid out anew at each size, and without a scrollbar while it is small. Held
    // against the anchored corner, so that nothing in it moves while the box grows away from that corner.
    hold(body, {
      overflow: 'hidden',
      ...('growLeft' in el.dataset && { alignItems: 'flex-end' }),
      ...(up && short && { justifyContent: 'flex-end' }),
    })
    shown(body, REACH.first)
    // The entries lie still, and each comes to light as the edge of the box gets to it: one movement, not one per row.
    for (const { row, width, height, far } of rows) {
      hold(row, { width: width + 'px', minWidth: width + 'px', height: height + 'px', minHeight: height + 'px', flex: 'none' })
      shown(row, REACH.first + far * REACH.last)
    }
  }
  const title = el.querySelector(':scope > [data-grow-head] [data-grow-title]')
  if (title) shown(title, REACH.first)
  // The glass is there early on the way in, and so goes last on the way out, once it lies on the control.
  const early: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }]
  const glass = el.querySelector(':scope > .fg')
  if (glass) rest.push(glass.animate(early, { ...step, easing: 'linear' }))
  rest.push(el.animate(early, { ...step, easing: 'linear', pseudoElement: '::before' }))
  // Its shadow comes up over the whole of the growth.
  rest.push(el.animate(FADE, { ...step, easing: 'ease-in-out', pseudoElement: '::after' }))
  shaping.set(el, { steps, origin, control, out: control ? MOTION.fold : MOTION.shut })
  el.dataset.morphing = ''
  void steps[0]!.finished.then(() => settle(el), () => {})
  return [...steps, ...rest]
}
/**
 * Runs `change`, which moves a surface or fills it anew, on the surface as it really is: a growth under way is taken off
 * for that and then goes on, towards the new size, from the moment it had got to.
 */
export function refit(el: HTMLElement, change: () => void) {
  const shape = shaping.get(el)
  const came = playing.get(el)
  const at = shape?.steps[0]!.playState === 'running' ? shape.steps[0]!.currentTime : null
  if (!shape || !came || at === null) return change()
  for (const a of came) a.cancel()
  change()
  const anims = stretch(el, shape.control?.isConnected ? layoutBox(shape.control) : shape.origin, shape.control)
  for (const a of anims) a.currentTime = at
  playing.set(el, anims)
}
/** Brings a growth under way to its end at once: something is about to be placed against the surface. */
export function settleNow(el: HTMLElement) {
  if (shaping.get(el)?.steps[0]!.playState !== 'running') return
  for (const a of playing.get(el) ?? []) a.finish()
  settle(el)
}
/** Ends whatever plays on a surface at once: it is about to be used for something else, in another place. */
export function cut(el: HTMLElement) {
  for (const a of playing.get(el) ?? []) a.cancel()
  const gone = faded.get(el)
  for (const a of gone ? [...gone.fades, ...gone.came] : []) a.cancel()
  for (const a of el.getAnimations({ subtree: true })) if (a.playbackRate < 0) a.cancel()
  playing.delete(el)
  shaping.delete(el)
  faded.delete(el)
  delete el.dataset.leaving
  delete el.dataset.morphing
}

/**
 * Brings a floating surface in. The surface itself only moves, while its parts fade: an opacity on the whole would
 * switch off the live blur of its glass until the end. It grows out of `origin` (what was pressed to open it);
 * without one it starts at the transform `from`. With `grow`, it is `origin` itself that becomes the surface (stretch).
 */
export function appear(el: HTMLElement, from: string, ms: number, origin?: DOMRect, grow?: Source, easing: string = EASE) {
  const calm = reducedMotion()
  const morph = !calm && !!origin
  watchFrames()
  let anims: Animation[]
  if (morph && grow) anims = stretch(el, origin, grow.control)
  else {
    shaping.delete(el)
    const opt: KeyframeAnimationOptions = {
      duration: calm ? MOTION.fast : morph ? MOTION.spring : ms,
      easing: morph ? SPRING_EASE : easing,
      fill: 'backwards',
    }
    const start = morph ? transformOnto(el, origin) : from
    // A way that goes past its end and back is for the shape alone.
    const fade = easing === EASE ? opt : { ...opt, easing: EASE }
    anims = calm ? [] : [el.animate([{ transform: start }, { transform: 'none' }], opt)]
    for (const kid of el.children) {
      // The words come once the shape is near its own, or they would be seen squeezed; the glass shows the shape.
      const late = morph && !kid.classList.contains('fg')
      anims.push(kid.animate(late ? [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }] : FADE, fade))
    }
    anims.push(el.animate(FADE, { ...fade, pseudoElement: '::after' }))
  }
  playing.set(el, anims)
  if (morph) letThrough(el, anims[0]!, origin)
}
/** Whether what a stretched surface came out of is no longer where the surface could draw back into it. */
function moved(el: HTMLElement, { control, origin }: Shape) {
  if (!control) return false
  if (!control.isConnected) return true
  const now = layoutBox(control)
  if (!now.width) return true
  const side = 'growLeft' in el.dataset ? now.right - origin.right : now.left - origin.left
  return Math.abs(side) > HOME || Math.abs(now.top - origin.top) > HOME
}
/** Plays the way in backwards, faster, from where it is. Resolves once the surface is out of sight. */
export function disappear(el: HTMLElement): Promise<unknown> {
  el.dataset.leaving = ''
  const came = playing.get(el)
  playing.delete(el)
  if (!came) return Promise.resolve()
  const shape = shaping.get(el)
  const out = shape?.out ?? MOTION.exit
  // An animation only ends when a frame is drawn. Without one (the window hidden, the graphics card busy) the surface
  // still has to go, and what waits for it, such as the action of a dialog, still has to run.
  const over = (anims: Animation[], ms: number) =>
    Promise.race([Promise.allSettled(anims.map((a) => a.finished)), new Promise((done) => setTimeout(done, ms * 2))])
  if (shape && moved(el, shape)) {
    for (const a of came) if (a.playState === 'running') a.pause()
    // Its parts, not the whole: an opacity on the whole would switch off the blur of its glass at once.
    const gone: KeyframeAnimationOptions = { duration: MOTION.exit, fill: 'forwards' }
    const fades = [...el.children].map((kid) => kid.animate([{ opacity: 1 }, { opacity: 0 }], gone))
    for (const pseudoElement of ['::before', '::after']) fades.push(el.animate([{ opacity: 1 }, { opacity: 0 }], { ...gone, pseudoElement }))
    faded.set(el, { fades, came })
    return over(fades, MOTION.exit)
  }
  if (shape) {
    el.dataset.morphing = ''
    // Only from the end of the way, where every curve is in the same place: one cut short turns around on its own.
    if (shape.steps.every((a) => a.playState === 'finished')) {
      for (const a of shape.steps) a.effect?.updateTiming({ easing: FOLD_EASE })
      // What it came out of may have taken another size meanwhile (a choice made in a list): it draws back into that.
      const now = shape.control && layoutBox(shape.control)
      if (now && (now.width !== shape.origin.width || now.height !== shape.origin.height))
        (shape.steps[0]!.effect as KeyframeEffect).setKeyframes(boxes(el, now, shape.control))
    }
  }
  for (const a of came) {
    a.effect?.updateTiming({ fill: 'both' })
    // With its delay, which is gone through as well: whatever is slowest says when the surface is out of sight.
    a.updatePlaybackRate(-Math.max(1, Number(a.effect?.getComputedTiming().endTime) / out))
    if (a.playState === 'finished') a.play()
  }
  return over(came, out)
}
/** Turns an exit that is under way around, for a surface asked for again before it was gone. False when there was none. */
export function stay(el: HTMLElement) {
  delete el.dataset.leaving
  const gone = faded.get(el)
  if (gone) {
    faded.delete(el)
    for (const a of gone.fades) a.cancel()
    for (const a of gone.came) if (a.playState === 'paused') a.play()
    playing.set(el, gone.came)
    return true
  }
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

/** Places a surface against the control it grows out of, and says what that was (ui/Grow). */
export type Placement = (el: HTMLElement) => (Source & { origin: DOMRect }) | undefined
/** Brings a surface in: grown out of its control when `place` names one, else out of what was pressed. */
function enter(el: HTMLElement, from: string, ms: number, place: Placement | undefined, morph = true, easing?: string) {
  const source = place?.(el)
  if (source) appear(el, from, ms, source.origin, source, easing)
  else appear(el, from, ms, morph ? triggerRect() : undefined, undefined, easing)
}

/**
 * For a surface drawn while `open` is set: says whether to draw it, which it still does while the surface plays out.
 * Opened again in the middle of that, it turns around where it is.
 */
export function useLinger(ref: RefObject<HTMLElement | null>, open: boolean, from: string, ms: number = MOTION.base, place?: Placement) {
  const [drawn, setDrawn] = useState(open)
  if (open && !drawn) setDrawn(true)
  const placing = useRef(place)
  placing.current = place
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !drawn) return
    if (open) {
      if (!stay(el)) enter(el, from, ms, placing.current)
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
 * nothing was pressed for). With `place` it is the control itself that becomes the surface. It comes in when it mounts;
 * `leave(then)` plays it out and then runs `then`. The first call wins, so a click that also dismisses the surface cannot
 * close it twice.
 */
export function usePresence(
  ref: RefObject<HTMLElement | null>,
  from: string,
  ms: number = MOTION.base,
  morph = true,
  place?: Placement,
  /** For the way in from `from`, when it is not the usual one: ELASTIC_EASE for a small thing that pops. */
  easing?: string,
) {
  const leaving = useRef(false)
  const placing = useRef(place)
  placing.current = place
  useLayoutEffect(() => {
    const el = ref.current
    if (el) enter(el, from, ms, placing.current, morph, easing)
  }, [ref, from, ms, morph, easing])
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
