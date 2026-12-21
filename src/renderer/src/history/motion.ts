// Owner: R7. Motion primitives of the history (plan 6.5). Only transform and opacity are animated, and every
// primitive degrades under prefers-reduced-motion: it resolves at once and creates no animation, except
// where its doc says what it keeps instead (the enter highlight stays, as a colour change).
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import { MOTION, SPRING, reducedMotion } from '../motion'

/** Whether the user asked for reduced motion; follows changes. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(reducedMotion)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(query.matches)
    query.addEventListener('change', on)
    return () => query.removeEventListener('change', on)
  }, [])
  return reduced
}

/* ------------------------------------------------------------------ helpers --- */

/** A state to animate from, relative to the element's resting place. */
export type Pose = { x?: number; y?: number; scale?: number; opacity?: number }
export type SpringOptions = {
  /** Defaults to MOTION.page (240ms); the spring easing is stretched over it. */
  ms?: number
  /** Replaces the spring, e.g. an ease-in for exits. */
  easing?: string
  delay?: number
}

const transformOf = ({ x = 0, y = 0, scale = 1 }: Pose) =>
  scale === 1 ? `translate(${x}px, ${y}px)` : `translate(${x}px, ${y}px) scale(${scale})`

/** The animation each element was last given by these primitives; a new one starts from where the old one is. */
const running = new WeakMap<Element, Animation>()

/** `Element.animate` may be missing (old runtimes, tests); callers then act as if motion were reduced. */
const canAnimate = (el: Element) => typeof el.animate === 'function' && !reducedMotion()

/** Translation (px) of a computed `transform` value (`none` or `matrix(a, b, c, d, e, f)`). */
export function parseTranslate(transform: string | undefined): { x: number; y: number } {
  const m = /^matrix\(([^)]+)\)$/.exec(transform?.trim() ?? '')
  if (!m) return { x: 0, y: 0 }
  const v = m[1].split(',').map(Number)
  return { x: v[4] || 0, y: v[5] || 0 }
}

function play(el: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  running.get(el)?.cancel()
  const animation = el.animate(frames, options)
  running.set(el, animation)
  const done = () => {
    if (running.get(el) === animation) running.delete(el)
  }
  return animation.finished.then(done, done)
}

/**
 * Springs `el` from `from` (relative to its resting place) to rest. Interruptible: it replaces an animation these
 * primitives started on the same element earlier. Reduced motion: resolves at once, nothing is created.
 */
export function springTo(el: Element, from: Pose, options: SpringOptions = {}): Promise<void> {
  if (!canAnimate(el)) return Promise.resolve()
  return play(
    el,
    [
      { transform: transformOf(from), opacity: from.opacity ?? 1 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: options.ms ?? MOTION.page, easing: options.easing ?? SPRING.easing, delay: options.delay ?? 0 },
  )
}

/* -------------------------------------------------------------------- FLIP --- */

/** Rows beyond this many moving elements are not animated (they would be off screen or too many to read). */
const FLIP_LIMIT = 120
/** Where each child last was, in the container's scrolling content space. */
const placed = new WeakMap<Element, { x: number; y: number }>()

/**
 * FLIP step for the children of `container` marked `data-flip-key`: measures where each one is now, and plays a move
 * from where it was. Elements outside the container's viewport (before and after) are only recorded.
 * Interruptible: the position an element visually has at this moment (layout + running transform) is the start.
 */
export function flipChildren(container: HTMLElement): void {
  const box = container.getBoundingClientRect()
  const animate = !reducedMotion()
  let moved = 0
  for (const el of container.querySelectorAll<HTMLElement>('[data-flip-key]')) {
    const rect = el.getBoundingClientRect()
    // The rect includes a running transform; the layout position does not.
    const flight = animate && running.has(el) ? parseTranslate(getComputedStyle(el).transform) : { x: 0, y: 0 }
    const now = {
      x: rect.left - box.left + container.scrollLeft - flight.x,
      y: rect.top - box.top + container.scrollTop - flight.y,
    }
    const before = placed.get(el)
    placed.set(el, now)
    if (!animate || !before || typeof el.animate !== 'function') continue
    // Visual start = old layout position + the transform still in flight.
    const dx = before.x + flight.x - now.x
    const dy = before.y + flight.y - now.y
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
    // Only elements that are, or were, in view move; the rest jump (they are not seen).
    const inView = (top: number) => top < box.bottom && top + rect.height > box.top
    if (!inView(rect.top) && !inView(rect.top + dy)) continue
    if (++moved > FLIP_LIMIT) break
    void springTo(el, { x: dx, y: dy })
  }
}

/**
 * Moves the children of `container` marked `data-flip-key` from their old place to the new one (FLIP) whenever
 * `keys` changes. Interruptible: a move that starts while one runs starts from where the element is.
 */
export function useFlipList(container: RefObject<HTMLElement | null>, keys: readonly string[]): void {
  useLayoutEffect(() => {
    if (container.current) flipChildren(container.current)
  }, [container, keys])
}

/* --------------------------------------------------------- enter highlight --- */

/**
 * The keys that count as new commits: unseen keys that are in front of the previously first key (a commit made or
 * fetched since). Nothing on the first list, after an empty list, when the old head is gone (a filter changed the
 * list), or for rows appended by paging.
 */
export function freshKeys(previous: readonly string[] | undefined, keys: readonly string[]): string[] {
  if (!previous?.length) return []
  const head = keys.indexOf(previous[0])
  if (head <= 0) return []
  const seen = new Set(previous)
  return keys.slice(0, head).filter((k) => !seen.has(k))
}

/** How long a new row stays highlighted. */
export const HIGHLIGHT_MS = 1000

/**
 * Keys that are new since the last render (not on the first one, not rows appended by paging), for a one-off
 * highlight that lasts one second. Kept under reduced motion: it is a colour, not movement.
 */
export function useEnterHighlight(keys: readonly string[]): Set<string> {
  const previous = useRef<readonly string[] | undefined>(undefined)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    const added = freshKeys(previous.current, keys)
    previous.current = keys
    if (!added.length) return
    setFresh((old) => new Set([...old, ...added]))
    // No cleanup on purpose: a later change must not cancel this timer, or its keys would stay highlighted.
    setTimeout(() => setFresh((old) => new Set([...old].filter((k) => !added.includes(k)))), HIGHLIGHT_MS)
  }, [keys])
  return fresh as Set<string>
}

/* ----------------------------------------------------------------- stagger --- */

/** Delay (ms) of the `i`th item of a list: 30ms apart, at most 10 steps; 0 under reduced motion. */
export const staggerMs = (i: number) => (reducedMotion() ? 0 : Math.min(Math.max(i, 0), 10) * 30)

/** Style that delays the entrance of the `i`th item of a list (30ms apart, at most 10 steps). */
export function stagger(i: number): CSSProperties {
  return { '--stagger': `${staggerMs(i)}ms` } as CSSProperties
}

/* ------------------------------------------------------- squash and drop --- */

const center = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })

/**
 * Folds `rows` into `target` (squash or fixup done): the rows shrink towards the target, which pops slightly and
 * settles. Rows end hidden (fill forwards); remove them when this resolves. Reduced motion: resolves at once.
 */
export async function collapseInto(rows: HTMLElement[], target: HTMLElement): Promise<void> {
  if (!rows.length || !canAnimate(target)) return
  const to = center(target.getBoundingClientRect())
  await Promise.all(
    rows.map((row) => {
      const from = center(row.getBoundingClientRect())
      return play(
        row,
        [
          { transform: 'translate(0, 0) scale(1)', opacity: 1 },
          { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) scale(0.6)`, opacity: 0 },
        ],
        { duration: MOTION.base, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
      )
    }),
  )
  await springTo(target, { scale: 1.03 }, { ms: MOTION.tab })
}

/** Slides `row` out to the left (a dropped commit); it stays hidden. Resolves when finished. Reduced motion: resolves at once. */
export async function slideOut(row: HTMLElement): Promise<void> {
  if (!canAnimate(row)) return
  await play(
    row,
    [
      { transform: 'translateX(0)', opacity: 1 },
      { transform: 'translateX(-32px)', opacity: 0 },
    ],
    { duration: MOTION.base, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
  )
}

/* ------------------------------------------------- rows leaving after a rewrite --- */

/**
 * Identity of a commit's row across a rewrite, which changes every hash after the first rewritten commit: author,
 * author date and subject survive a reorder, a drop or a fixup of another commit. Repeats get a counter.
 */
export function motionKeys(commits: readonly { author: string; date: string; subject: string }[]): string[] {
  const seen = new Map<string, number>()
  return commits.map((c) => {
    const id = `${c.author}\u0001${c.date}\u0001${c.subject}`
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    return n ? `${id}\u0001${n}` : id
  })
}

type Exit = { hash: string; ghost: HTMLElement; rect: DOMRect; into?: string }
let exits: { list: Exit[]; until: number } | undefined
const rowOf = (hash: string) =>
  document.querySelector<HTMLElement>(`[data-testid="history-row"][data-hash="${CSS.escape(hash)}"]`)

/**
 * Before a rewrite is sent: copies of the rows that will leave, `into` naming the commit a squash or fixup folds
 * them into. When the list next shows without them, `playExits` plays them out (a dropped row slides out, a folded
 * one collapses into its target). Kept 15 s at most, so a cancelled confirmation leaves nothing behind. Reduced
 * motion: nothing is kept.
 */
export function expectExits(items: readonly { hash: string; into?: string }[]): void {
  exits = undefined
  if (reducedMotion()) return
  const list = items.flatMap(({ hash, into }): Exit[] => {
    const row = rowOf(hash)
    if (!row) return []
    const target = into ? rowOf(into)?.dataset.motionKey : undefined
    return [{ hash, ghost: row.cloneNode(true) as HTMLElement, rect: row.getBoundingClientRect(), into: target }]
  })
  if (list.length) exits = { list, until: Date.now() + 15_000 }
}

/**
 * Runs a rewrite with its exits expected; a write that did not happen (cancelled at the confirmation, or failed)
 * drops them, so a later list change cannot play them.
 */
export async function withExits(items: readonly { hash: string; into?: string }[], run: () => Promise<string | null>) {
  expectExits(items)
  const result = await run()
  if (result === null) exits = undefined
  return result
}

/** Plays the exits `expectExits` kept, once none of their commits is in `list` (the hashes after the rewrite). */
export function playExits(container: HTMLElement, list: readonly string[]): void {
  const e = exits
  if (!e) return
  if (Date.now() > e.until) return void (exits = undefined)
  // Only built when exits are pending: the list may hold many thousands of commits.
  const present = new Set(list)
  if (e.list.some((x) => present.has(x.hash))) return
  exits = undefined
  const box = container.getBoundingClientRect()
  for (const x of e.list) {
    const g = x.ghost
    for (const name of ['data-testid', 'data-nav', 'data-flip-key', 'data-hash', 'data-motion-key', 'id']) g.removeAttribute(name)
    g.setAttribute('aria-hidden', 'true')
    g.inert = true
    g.classList.add('hx-ghost')
    Object.assign(g.style, {
      left: x.rect.left - box.left + 'px',
      top: x.rect.top - box.top + 'px',
      width: x.rect.width + 'px',
      height: x.rect.height + 'px',
    })
    container.appendChild(g)
    const target = x.into ? container.querySelector<HTMLElement>(`[data-motion-key="${CSS.escape(x.into)}"]`) : null
    void (target ? collapseInto([g], target) : slideOut(g)).finally(() => g.remove())
  }
}

/* ------------------------------------------------------------ the rest of 6.5 --- */

/** Pops `el` in (a check mark): scale 0.5 to 1 with the spring. Reduced motion: nothing. */
export const popIn = (el: Element) => springTo(el, { scale: 0.5, opacity: 0 }, { ms: MOTION.base })

/** Slides a panel in from the `edge` it comes from, 240ms. Reduced motion: nothing (it just appears). */
export function slideIn(el: Element, edge: 'right' | 'left' | 'bottom' | 'top' = 'right'): Promise<void> {
  const d = { right: [24, 0], left: [-24, 0], bottom: [0, 24], top: [0, -24] }[edge]
  return springTo(el, { x: d[0], y: d[1], opacity: 0 }, { ms: MOTION.modal })
}

/** transform-origin (CSS) that makes a card at `card` grow out of its `anchor` (both as bounding boxes). */
export function popOrigin(anchor: DOMRect, card: DOMRect): string {
  const clamp = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), max))
  const a = center(anchor)
  return `${clamp(a.x - card.left, card.width)}px ${clamp(a.y - card.top, card.height)}px`
}

