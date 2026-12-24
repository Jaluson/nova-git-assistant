import { type ComponentProps, useRef } from 'react'
import { useSharedIndicator } from '@/motion/indicator'
import './Glide.css'

/**
 * The box of a list whose chosen row lies on a ground that glides from row to row. `chosen` is the selector of that row,
 * which paints no ground of its own; rows are positioned, so that they lie above it. Around a <ul>, not instead of it.
 * The chosen row may be the one with the focus.
 */
export function Glide({ chosen, className = '', children, ...rest }: { chosen: string } & Omit<ComponentProps<'div'>, 'ref'>) {
  const box = useRef<HTMLDivElement>(null)
  const ground = useRef<HTMLSpanElement>(null)
  const place = useSharedIndicator(box, ground, chosen)
  return (
    <div onFocus={place} onBlur={place} {...rest} className={('ui-glide ' + className).trim()} ref={box}>
      <span className="shared-indicator" ref={ground} aria-hidden="true" />
      {children}
    </div>
  )
}
