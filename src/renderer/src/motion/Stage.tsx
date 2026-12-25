import { Activity, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HOLD_MS } from './held'
import { enterView, type Side } from './enter'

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
 * Lay out the requested view out of sight until it has content (HOLD_MS at most). Swap the two in one
 * paint, since even a fully opaque layer has transparent glass panels. If another request interrupts
 * the wait, keep the last view actually shown on screen. The view that takes the place then slides in (enter.ts):
 * sideways with `sideways`, for views that stand next to each other in the order given; from where `side` says, when
 * it knows where the two lie; otherwise from below.
 */
export function Stage({
  show,
  layers,
  sideways,
  side,
}: {
  show: string
  layers: readonly Layer[]
  sideways?: boolean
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
  // A view no longer offered (a closed tab) is not kept.
  for (const name of drawn.current.keys()) if (!layers.some((l) => l.name === name)) drawn.current.delete(name)

  useLayoutEffect(() => {
    if (visible === show) return
    const until = performance.now() + HOLD_MS
    let frame = 0
    const look = () => {
      const next = root.current?.querySelector(':scope > .stage-layer[data-open]')
      if (holding && next?.querySelector(PLACEHOLDER) && performance.now() < until) frame = requestAnimationFrame(look)
      else setVisible(show)
    }
    look()
    return () => cancelAnimationFrame(frame)
  }, [show, visible, holding])

  // The view last on screen. Not set before there is one, so the first does not slide in; and kept while this stage is
  // itself out of sight, so coming back to it does not play again.
  const shown = useRef<string>(undefined)
  useLayoutEffect(() => {
    if (visible !== show || !drawn.current.has(visible)) return
    const last = shown.current
    shown.current = visible
    const page = root.current?.querySelector<HTMLElement>(':scope > .stage-layer[data-open]')
    if (!last || last === visible || !page) return
    const at = (name: string) => layers.findIndex((l) => l.name === name)
    const beside: Side = [at(visible) > at(last) ? 1 : -1, 0]
    enterView(root.current!, page, sideways ? beside : (side?.(last, visible) ?? [0, 1]))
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
