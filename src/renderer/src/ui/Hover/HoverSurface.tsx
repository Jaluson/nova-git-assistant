import { type ComponentPropsWithRef, useEffect, useState } from 'react'
import { FloatGlass } from '@/ui/Glass'
import { OPEN_MS, type Reach } from './reach'
import './Hover.css'

/** Fills while the surface is up; full, the surface can be moved into. */
function Ring({ reach, inline }: { reach: Reach; inline?: boolean }) {
  const [full, setFull] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      setFull(true)
      reach.opened()
    }, OPEN_MS)
    return () => {
      clearTimeout(timer)
      reach.closed()
    }
  }, [reach])
  return (
    <svg className="hover-ring" viewBox="0 0 16 16" data-full={full || undefined} data-inline={inline || undefined} aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="6" pathLength="1" style={{ animationDuration: OPEN_MS + 'ms' }} />
    </svg>
  )
}

/**
 * Whatever hovering shows (a card or a hint): a floating sheet with a ring in its corner. The pointer passes through it
 * until the ring is full.
 */
export function HoverSurface({
  reach,
  shows,
  inline,
  onEnter,
  onLeave,
  className,
  children,
  ...rest
}: ComponentPropsWithRef<'div'> & {
  reach: Reach
  /** What the surface is about, when the same element goes on to show something else: the ring then starts over. */
  shows?: string | number
  /** The ring sits at the end of a one-line hint instead of in the corner of a card. */
  inline?: boolean
  onEnter?: () => void
  onLeave?: () => void
}) {
  return (
    <div
      {...rest}
      className={['float', 'hover-surface', className].filter(Boolean).join(' ')}
      onPointerEnter={() => {
        reach.enter()
        onEnter?.()
      }}
      onPointerLeave={() => {
        reach.leave()
        onLeave?.()
      }}
    >
      <FloatGlass />
      {children}
      <Ring key={shows} reach={reach} inline={inline} />
    </div>
  )
}
