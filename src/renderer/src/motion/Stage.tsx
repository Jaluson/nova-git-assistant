import { Activity, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HOLD_MS } from './held'
import { arriveView, leaveView, type Side } from './enter'
import { reducedMotion } from './timing'

export type Layer = {
  name: string
  /** Draws the view; only called while the view is the open one. */
  render: () => ReactNode
  /** Kept out of sight when left (state, scroll place, DOM), with its effects stopped, instead of being unmounted. */
  keep?: boolean
}
/**
 * Runs `hide` when the view around the component is put out of sight, or the component goes away: what lies over the page
 * (a menu, a panel, a card) must not be there when the view comes back.
 */
export function useOnHide(hide: () => void) {
  const latest = useRef(hide)
  latest.current = hide
  useEffect(() => () => latest.current(), [])
}
/** What a view still loading for the first time shows. */
const PLACEHOLDER = '.skeleton, .hx-skeleton, .loading'

/**
 * Lay out the requested view out of sight until it has content (HOLD_MS at most, twice that with less motion). Swap the two in one
 * paint, since even a fully opaque layer has transparent glass panels. If another request interrupts
 * the wait, keep the last view actually shown on screen. The one left then fades away and the panels of the new one
 * come in one by one (enter.ts), from where `side` says; without it the views stand next to each other in the order given.
 */
export function Stage({
  show,
  layers,
  side,
}: {
  show: string
  layers: readonly Layer[]
  side?: (from: string, to: string) => Side
}) {
  const root = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(show)
  const holding = visible !== show && layers.some((l) => l.name === visible)
  /** The last drawing of each view that is (or may again be) on the page. */
  const drawn = useRef(new Map<string, ReactNode>())
  // Revealing a prepared view does not require rendering it again.
  const from = useRef<{ layers: readonly Layer[]; show: string }>(undefined)
  const same = from.current?.layers === layers && from.current.show === show
  from.current = { layers, show }
  /** The side the view `b` comes from, as seen from `a`. */
  const towards = (a: string, b: string): Side => {
    const at = (name: string) => layers.findIndex((l) => l.name === name)
    return side?.(a, b) ?? [at(b) > at(a) ? 1 : -1, 0]
  }
  /** The fade of the view being left; held through a change of mind about which comes next. */
  const leaving = useRef<Animation[]>(undefined)
  // A view no longer offered (a closed tab) is not kept.
  for (const name of drawn.current.keys()) if (!layers.some((l) => l.name === name)) drawn.current.delete(name)

  useLayoutEffect(() => {
    // Swapped, or back to the view still on screen: what had begun to leave is whole again.
    if (visible === show) {
      leaving.current?.forEach((a) => a.cancel())
      leaving.current = undefined
      return
    }
    // With less motion there is no fade-out to cover the rest of a slow first read (a repository just opened starts
    // several Git processes at once), so the wait itself is longer.
    const until = performance.now() + (reducedMotion() ? 2 * HOLD_MS : HOLD_MS)
    let frame = 0
    let dropped = false
    const swap = () => {
      const old = root.current?.querySelector<HTMLElement>(':scope > .stage-layer[data-leaving]')
      // A stage itself out of sight has nothing to show leaving.
      if (!old || document.hidden || !root.current!.checkVisibility({ visibilityProperty: true })) return setVisible(show)
      leaving.current ??= leaveView(root.current!, old, towards(visible, show))
      const [out] = leaving.current
      if (!out) return setVisible(show)
      out.finished.then(
        () => dropped || setVisible(show),
        () => {},
      )
    }
    const look = () => {
      const next = root.current?.querySelector(':scope > .stage-layer[data-open]')
      if (holding && next?.querySelector(PLACEHOLDER) && performance.now() < until) frame = requestAnimationFrame(look)
      else swap()
    }
    look()
    return () => {
      dropped = true
      cancelAnimationFrame(frame)
    }
  }, [show, visible, holding])

  // The view last on screen. Not set before there is one, so the first does not slide in; and kept while this stage is
  // itself out of sight, so coming back to it does not play again.
  const shown = useRef<string>(undefined)
  useLayoutEffect(() => {
    if (visible !== show || !drawn.current.has(visible)) return
    const last = shown.current
    shown.current = visible
    const page = root.current?.querySelector<HTMLElement>(':scope > .stage-layer[data-open]')
    if (!last || last === visible || !page || !root.current!.checkVisibility({ visibilityProperty: true })) return
    arriveView(root.current!, page, towards(last, visible))
  })

  return (
    <div className="stage" ref={root}>
      {/* In the order given, not the order opened, so where a view is on the page never depends on what was used first. */}
      {layers.map(({ name, render, keep }) => {
        const open = name === show
        const left = holding && name === visible
        if (open) {
          if (!same || !drawn.current.has(name)) drawn.current.set(name, render())
        }
        else if (!left && !keep) drawn.current.delete(name)
        if (!drawn.current.has(name)) return null
        return (
          <Activity key={name} mode={open || left ? 'visible' : 'hidden'}>
            <div
              className="stage-layer"
              data-open={open || undefined}
              data-leaving={left ? 'hold' : undefined}
              data-pending={(open && holding) || undefined}
              inert={(left || (open && holding)) || undefined}
            >
              {drawn.current.get(name)}
            </div>
          </Activity>
        )
      })}
    </div>
  )
}
