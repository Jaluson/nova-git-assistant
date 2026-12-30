import { type RefCallback, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ghostOf, playOut } from './ghost'
import { SPRING_EASE } from './spring'
import { EASE, EASE_GROW, MOTION, reducedMotion } from './timing'
import { forgetPlaces } from './flip'

/*
 * Shape changes: what a press opens grows out of what was pressed, a block that comes or goes opens or closes the room
 * it takes, and a pane that changes place keeps its identity on the way.
 */

/* -------------------------------------------------------------- the trigger --- */
/** How long after a press what appears still counts as its doing; reading Git may come in between. */
const ANSWER_MS = 1500
const CONTROL = 'button, summary, a, input, [role=menuitem], [role=option], [role=tab], [data-nav]'
let pressed: { rect: DOMRect; at: number } | undefined

const press = (rect: DOMRect | undefined) => (pressed = rect && { rect, at: performance.now() })
/** The rows of lists: only stepping among these says which way one is going. */
const ROW = '[data-nav], [data-flip]'
/** Whether the last step through things went down (1) or up (-1): what takes another's place comes from that side. */
let heading: 1 | -1 = 1
let pressedAt = 0
export const stepDirection = () => heading
function head(next: 1 | -1) {
  if (next === heading) return
  heading = next
  // Sheets that animate by themselves read it from here.
  document.documentElement.toggleAttribute('data-heading-up', next < 0)
}
const controlAt = (target: EventTarget | null) => (target instanceof Element ? target.closest(CONTROL) : null)
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => {
      // A context menu belongs to the point, not to the whole row under it.
      press(e.button === 2 ? new DOMRect(e.clientX, e.clientY) : controlAt(e.target)?.getBoundingClientRect())
      // Read before this writes: head() touches the root.
      if (!(e.target instanceof Element) || !e.target.closest(ROW)) return
      head(e.clientY < pressedAt ? -1 : 1)
      pressedAt = e.clientY
    },
    true,
  )
  // Enter and Space press what has the focus. Any other key (a shortcut) has no place on screen.
  document.addEventListener(
    'keydown',
    (e) => {
      // Arrows and the keys for the next and previous file, not those typed into a field.
      const typing = e.target instanceof Element && e.target.closest('input, textarea, [contenteditable=true]')
      if (!typing && (e.key === 'ArrowDown' || e.key === ']')) head(1)
      else if (!typing && (e.key === 'ArrowUp' || e.key === '[')) head(-1)
      if (e.key === 'Enter' || e.key === ' ') press(controlAt(e.target)?.getBoundingClientRect())
      else if (e.key !== 'Shift' && e.key !== 'ContextMenu') press(undefined)
    },
    true,
  )
}
/** Where the control that was just pressed is, if one was. */
export const triggerRect = () => (pressed && performance.now() - pressed.at < ANSWER_MS ? pressed.rect : undefined)

/**
 * The box `el` takes in the layout, in window coordinates: around the same centre as it is seen, but not made smaller by a
 * press it is giving way to (`scale`) or by being tucked away.
 */
export function layoutBox(el: Element): DOMRect {
  const r = el.getBoundingClientRect()
  const { offsetWidth: w = r.width, offsetHeight: h = r.height } = el as HTMLElement
  return new DOMRect(r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h)
}

/** A surface never starts smaller than this part of itself, or there would be no shape to follow. */
const SMALLEST = 0.15
/** The transform that lays `el` (at rest) over `from`. */
export function transformOnto(el: Element, from: DOMRect): string {
  const to = el.getBoundingClientRect()
  if (!to.width || !to.height) return 'none'
  const [ox = 0, oy = 0] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat)
  const sx = Math.max(SMALLEST, from.width / to.width)
  const sy = Math.max(SMALLEST, from.height / to.height)
  // Centre on centre, also where the smallest size is wider than what it comes from.
  const x = from.left + from.width / 2 - to.left - ox - sx * (to.width / 2 - ox)
  const y = from.top + from.height / 2 - to.top - oy - sy * (to.height / 2 - oy)
  return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
}

/** Takes `el`, already in its new shape and place, there from the shape it had (`from`). */
export function morphFrom(el: Element, from: DOMRect) {
  if (reducedMotion() || !from.width || !from.height) return
  const transform = transformOnto(el, from)
  if (transform !== 'none') el.animate([{ transform }, { transform: 'none' }], { duration: MOTION.spring, easing: SPRING_EASE })
}

/**
 * When `key` changes, measures the elements of `root` that match `selector` as the page still shows them, and hands each
 * to `play` once the new layout is in.
 */
function useChangeFrom(
  root: RefObject<HTMLElement | null>,
  selector: string,
  key: string | boolean,
  play: (el: HTMLElement, from: DOMRect) => void,
) {
  const seen = useRef(key)
  const before = useRef<[HTMLElement, DOMRect][]>([])
  if (seen.current !== key) {
    seen.current = key
    // Still rendering: the page shows the old layout, or how far a change cut short had got.
    before.current = [...(root.current?.querySelectorAll<HTMLElement>(selector) ?? [])].map((el) => [el, el.getBoundingClientRect()])
  }
  useLayoutEffect(() => {
    for (const [el, from] of before.current) if (el.isConnected) play(el, from)
    before.current = []
  }, [key])
}

/**
 * Morphs the elements of `root` that match `selector` when `key` (a layout choice) changes: each goes from the size and
 * place it had to the new one.
 */
export function useMorphLayout(root: RefObject<HTMLElement | null>, selector: string, key: string) {
  useChangeFrom(root, selector, key, morphFrom)
}

/* ------------------------------------------------------------ folding panes --- */
/** Names the fold of a pane and of what is in it, so one cut short is replaced. */
const FOLD = 'morph-fold'

/**
 * Folds the panes of `root` that match `selector` away, or back out, when `closed` changes: each gives up or takes its
 * room along the line it shares with its neighbours, which follow. What is in it keeps its open size and slides past
 * the edge. A closed pane is laid out with no size and hidden, not taken off the page (`display: none`); the width its
 * content keeps while it stays closed is the caller's to give.
 */
export function useFoldPanes(root: RefObject<HTMLElement | null>, selector: string, closed: boolean) {
  useChangeFrom(root, selector, closed, (el, from) => fold(el, from, closed))
}

function fold(el: HTMLElement, from: DOMRect, closed: boolean) {
  if (typeof el.animate !== 'function') return
  const parent = el.parentElement && getComputedStyle(el.parentElement)
  const size = parent?.flexDirection.startsWith('column') ? 'height' : 'width'
  const content = [...el.querySelectorAll<HTMLElement>(':scope > :not(.g)')]
  // Cut short, the content is still held at its open size: measured before that is let go.
  const holding = content
    .filter((child) => child.getAnimations().some((a) => a.id === FOLD))
    .map((child) => child.getBoundingClientRect()[size])
  for (const running of el.getAnimations({ subtree: true })) if (running.id === FOLD) running.cancel()
  const to = el.getBoundingClientRect()
  // Out of sight with everything around it, or nothing changes for this one.
  if (Math.abs(from[size] - to[size]) < 1) return
  if (reducedMotion()) {
    if (!closed) el.animate([{ opacity: 0 }, { opacity: 1 }], { id: FOLD, duration: MOTION.fast, easing: EASE })
    return
  }
  // As long either way, setting off softly: a wide sheet is followed by eye as it goes, and as it comes back.
  const o = { id: FOLD, duration: MOTION.view, easing: EASE_GROW }
  const shape = (box: DOMRect, opacity: number): Keyframe => ({
    [size]: box[size] + 'px',
    minWidth: '0px',
    minHeight: '0px',
    overflow: 'clip',
    visibility: 'visible',
    opacity,
  })
  el.animate([shape(from, closed ? 1 : 0), shape(to, closed ? 0 : 1)], o)
  const whole = Math.max(from[size], to[size], ...holding) + 'px'
  // Side by side the content stays against the edge it shares with the neighbour; one above the other, against the top.
  const held: Keyframe = size === 'width' ? { width: whole, alignSelf: 'flex-end' } : { height: whole, flex: 'none' }
  for (const child of content) child.animate([held, held], o)
}

/* ------------------------------------------------------- blocks in the flow --- */
/** A block as it is, and closed up to nothing: along the way its neighbours go to make room. */
function shapes(el: HTMLElement) {
  const s = getComputedStyle(el)
  const parent = el.parentElement && getComputedStyle(el.parentElement)
  // In a row it takes width; anywhere else, height. One that floats takes none and only scales.
  if (s.position === 'absolute' || s.position === 'fixed')
    return { floats: true, open: { opacity: 1, scale: '1' }, shut: { opacity: 0, scale: '0.9' } }
  const across = !!parent && parent.display.includes('flex') && parent.flexDirection.startsWith('row')
  const sides = across ? (['Left', 'Right'] as const) : (['Top', 'Bottom'] as const)
  const size = across ? 'width' : 'height'
  const open: Keyframe = { [size]: s[size], [across ? 'minWidth' : 'minHeight']: '0px', overflow: 'clip', opacity: 1 }
  const shut: Keyframe = { ...open, [size]: '0px', opacity: 0 }
  for (const side of sides)
    for (const prop of ['margin', 'padding'] as const) {
      open[prop + side] = s[`${prop}${side}`]
      shut[prop + side] = '0px'
    }
  return { floats: false, open, shut }
}
const fadeOnly = (k: Keyframe): Keyframe => ({ opacity: k.opacity })

/** Names the way in of a block. */
const GROW = 'morph-grow'
function grow(el: HTMLElement) {
  // Blocks inside have just started theirs (refs attach from the inside out): the outermost alone opens the room, or it
  // would measure them closed.
  for (const inner of el.getAnimations({ subtree: true })) if (inner.id === GROW) inner.cancel()
  const shape = shapes(el)
  let { open, shut } = shape
  // What floats brings its own way in (its glass would lose the blur behind a fading parent).
  if (shape.floats) return
  if (reducedMotion()) [open, shut] = [fadeOnly(open), fadeOnly(shut)]
  el.animate([shut, open], { id: GROW, duration: reducedMotion() ? MOTION.fast : MOTION.open, easing: EASE })
}

/** Closes up a copy of a block that has just been taken off the page, where it was. */
function shrink(gone: HTMLElement, parent: ParentNode, next: ChildNode | null) {
  const ghost = ghostOf(gone)
  parent.insertBefore(ghost, next?.parentNode === parent ? next : null)
  const { open, shut } = shapes(ghost)
  playOut(ghost, [open, shut], MOTION.shut)
}

/**
 * Ref for blocks a component shows and hides: `{error && <div ref={morph}>}`. One that appears opens its room, one
 * that goes closes it. What is there when the component first draws is simply there. Call it in the component that
 * holds the condition; several blocks may share it.
 */
export function useMorph(): RefCallback<HTMLElement> {
  const ready = useRef(false)
  useEffect(() => {
    ready.current = true
    return () => {
      ready.current = false
    }
  }, [])
  return useCallback((el: HTMLElement | null) => {
    if (!el) return
    if (ready.current && typeof el.animate === 'function') grow(el)
    return () => {
      const parent = el.parentNode
      const next = el.nextSibling
      if (!ready.current || !parent || typeof el.animate !== 'function' || reducedMotion()) return
      queueMicrotask(() => {
        // Still on the page (only out of sight), or gone together with everything around it: nothing to close.
        if (!el.isConnected && parent.isConnected) shrink(el, parent, next)
      })
    }
  }, [])
}

/* ------------------------------------------------------- lists only drawn open --- */
/**
 * For a list that is drawn only while open: it opens its room as it comes, and closes it before it goes. `drawn` says
 * whether to draw it, `moving` that it is on its way (nothing that lies over its rows should be shown meanwhile). `box`
 * is the list. What follows it moves with the layout, so flip.ts is told to measure anew instead of sliding it.
 */
export function useFoldList(box: RefObject<HTMLElement | null>, open: boolean) {
  const [drawn, setDrawn] = useState(open)
  const [moving, setMoving] = useState(false)
  if (open && !drawn) setDrawn(true)
  const was = useRef(open)
  const running = useRef<Animation>(undefined)
  const rest = useRef(true)

  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const el = box.current
    if (!el) return
    const root = el.closest<HTMLElement>('[data-flip-root]')
    // How far it had got, when turned round part-way.
    const got = running.current?.playState === 'running' ? el.getBoundingClientRect().height : undefined
    running.current?.cancel()
    const done = () => {
      if (root) forgetPlaces(root)
      setMoving(false)
      if (!open) setDrawn(false)
    }
    if (typeof el.animate !== 'function' || reducedMotion()) return done()
    if (root) forgetPlaces(root)
    el.inert = !open
    // Only what can be seen travels: a long list would otherwise cross the window in the last instant.
    const reach = Math.min(el.offsetHeight, innerHeight)
    const held = { minHeight: '0px', overflow: 'clip' }
    const shut = { ...held, height: (got ?? 0) + 'px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }
    const full = { ...held, height: (open ? reach : (got ?? reach)) + 'px', opacity: 1 }
    const anim = el.animate(open ? [shut, full] : [full, { ...shut, height: '0px' }], {
      duration: MOTION.view,
      easing: EASE_GROW,
      fill: open ? 'none' : 'forwards',
    })
    running.current = anim
    setMoving(true)
    anim.finished.then(done, () => {})
  }, [box, open])

  // A shared ground (ui/Glide) looks again, as it does when a <details> toggles.
  useLayoutEffect(() => {
    if (moving === !rest.current) return
    rest.current = !moving
    box.current?.dispatchEvent(new Event('toggle'))
  }, [box, moving])

  return { drawn, moving }
}
