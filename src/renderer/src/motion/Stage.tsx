import { Activity, type ReactNode, useEffect, useRef, useState } from 'react'
import { exitMs } from './timing'
import { HOLD_MS } from './held'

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
 * Shows one of several views that fill the same place, without a flash between them. The view that opens is opaque from
 * its first frame. The one it replaces stays on top as it was, until the new one has something to show (HOLD_MS at
 * most), then fades out, or simply goes when motion is reduced. A view left or out of sight is not drawn again, so
 * nothing in it changes on the way out.
 */
export function Stage({ show, layers }: { show: string; layers: readonly Layer[] }) {
  const root = useRef<HTMLDivElement>(null)
  const [turn, setTurn] = useState<{ show: string; leaving?: string; fading?: boolean }>({ show })
  // Set while rendering: in an effect, the old view would first be taken off the page and then put back.
  let now = turn
  if (turn.show !== show) {
    now = { show, leaving: turn.show }
    setTurn(now)
  }
  const { leaving, fading } = now
  /** The last drawing of each view that is (or may again be) on the page. */
  const drawn = useRef(new Map<string, ReactNode>())
  // A turn of its own (the old view starts to fade, or is gone) changes nothing in the views, so they are not drawn again.
  const from = useRef<readonly Layer[]>(undefined)
  const same = from.current === layers && turn.show === show
  from.current = layers
  // A view no longer offered (a closed tab) is not kept.
  for (const name of drawn.current.keys()) if (!layers.some((l) => l.name === name)) drawn.current.delete(name)

  useEffect(() => {
    if (!leaving) return
    if (fading) {
      const timer = setTimeout(() => setTurn({ show }), exitMs())
      return () => clearTimeout(timer)
    }
    const until = performance.now() + HOLD_MS
    let frame = 0
    const look = () => {
      const next = root.current?.querySelector(':scope > .stage-layer[data-open]')
      if (next?.querySelector(PLACEHOLDER) && performance.now() < until) frame = requestAnimationFrame(look)
      else setTurn(exitMs() ? { show, leaving, fading: true } : { show })
    }
    look()
    return () => cancelAnimationFrame(frame)
  }, [show, leaving, fading])

  return (
    <div className="stage" ref={root}>
      {/* In the order given, not the order opened, so where a view is on the page never depends on what was used first. */}
      {layers.map(({ name, render, keep }) => {
        const open = name === show
        const left = name === leaving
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
              data-leaving={left ? (fading ? 'fade' : 'hold') : undefined}
              inert={left || undefined}
            >
              {drawn.current.get(name)}
            </div>
          </Activity>
        )
      })}
    </div>
  )
}
