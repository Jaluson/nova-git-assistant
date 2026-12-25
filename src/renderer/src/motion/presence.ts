import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { watchFrames } from './budget'
import { ghostOf } from './ghost'
import { transformOnto, triggerRect } from './morph'
import { SPRING_EASE } from './spring'
import { useOnHide } from './Stage'
import { EASE, EASE_SWEEP, MOTION, reducedMotion } from './timing'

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
    if (x < origin.left - REST || x > origin.right + REST || y < origin.top - REST || y > origin.bottom + REST) done()
  }
  el.dataset.entering = ''
  addEventListener('pointermove', move, true)
  void growing.finished.then(done, done)
}
/**
 * Brings a floating surface in. The surface itself only moves, while its parts fade: an opacity on the whole would
 * switch off the live blur of its glass until the end. It grows out of `origin` (what was pressed to open it);
 * without one it starts at the transform `from`.
 */
export function appear(el: HTMLElement, from: string, ms: number, origin?: DOMRect) {
  const calm = reducedMotion()
  const morph = !calm && !!origin
  watchFrames()
  const opt: KeyframeAnimationOptions = {
    duration: calm ? MOTION.fast : morph ? MOTION.spring : ms,
    easing: morph ? SPRING_EASE : EASE,
    fill: 'backwards',
  }
  const start = morph ? transformOnto(el, origin) : from
  const anims: Animation[] = calm ? [] : [el.animate([{ transform: start }, { transform: 'none' }], opt)]
  for (const kid of el.children) {
    // The words come once the shape is near its own, or they would be seen squeezed; the glass shows the shape.
    const late = morph && !kid.classList.contains('fg')
    anims.push(kid.animate(late ? [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }] : FADE, opt))
  }
  for (const pseudoElement of ['::before', '::after']) anims.push(el.animate(FADE, { ...opt, pseudoElement }))
  playing.set(el, anims)
  if (morph) letThrough(el, anims[0]!, origin)
  const sheen = el.querySelector<HTMLElement>(':scope > .fg > .fg-sheen > i')
  if (sheen && !calm)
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
  for (const a of came) {
    a.effect?.updateTiming({ fill: 'both' })
    a.updatePlaybackRate(-Math.max(1, Number(a.effect?.getComputedTiming().duration) / MOTION.exit))
    if (a.playState === 'finished') a.play()
  }
  // An animation only ends when a frame is drawn. Without one (the window hidden, the graphics card busy) the surface
  // still has to go, and what waits for it, such as the action of a dialog, still has to run.
  const late = new Promise((done) => setTimeout(done, MOTION.exit * 2))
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
