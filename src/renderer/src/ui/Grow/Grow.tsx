import { type PointerEvent, type ReactNode, useLayoutEffect, useRef } from 'react'
import type { Growth } from './growth'
import './Grow.css'

/**
 * The head of a surface grown out of a control: the control's double, lying exactly over it. The control itself is
 * hidden (`data-grown`) for as long as this is drawn. Pressing the double puts the surface away, as pressing the control
 * did. `children` draws the double where a copy of the control would not do; `onPoint` follows the pointer onto it.
 */
export function GrowHead({
  growth,
  title = growth.title,
  children,
  onPress,
  onPoint,
}: {
  growth: Growth
  title?: ReactNode
  children?: ReactNode
  onPress: () => void
  onPoint?: () => void
}) {
  const holder = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const { control } = growth
    control.setAttribute('data-grown', '')
    return () => control.removeAttribute('data-grown')
  }, [growth.control])
  useLayoutEffect(() => {
    if (growth.face && !children) holder.current!.replaceChildren(growth.face)
  }, [growth])
  const { width, height } = growth.box
  // A name beside the double is a caption, not part of the control: then only the double is pointed at and pressed.
  const captioned = !!(growth.bare && title)
  const press = {
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      e.currentTarget.dataset.pointed = ''
      onPoint?.()
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      delete e.currentTarget.dataset.pointed
    },
    onClick: onPress,
  }
  return (
    <div className="grow-head" data-grow-head data-captioned={captioned || undefined} aria-hidden="true" {...(!captioned && press)}>
      <div className="grow-bar">
        {children ? (
          <span className="grow-face" style={{ width, height }} {...(captioned && press)}>
            {children}
          </span>
        ) : (
          <span className="grow-face" ref={holder} {...(captioned && press)} />
        )}
        {captioned && (
          <span className="grow-title" data-grow-title>
            {title}
          </span>
        )}
      </div>
    </div>
  )
}
