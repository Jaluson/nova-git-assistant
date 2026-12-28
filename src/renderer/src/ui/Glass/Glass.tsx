import { type ReactNode, useEffect } from 'react'
import { edgeLight, pane } from './place'
import './Glass.css'

/**
 * The glass of a panel: the first child of an element with `data-glass="thin"` (bars, the sidebar) or `"thick"`
 * (whatever is read), which must not scroll itself.
 */
export function Glass() {
  return (
    <span className="g" ref={pane} aria-hidden="true">
      <i className="g-tint" />
      <i className="g-edge">
        <i />
      </i>
    </span>
  )
}
/** The glass of something that floats: the first child of an element with the class `float`. */
export function FloatGlass() {
  return (
    <span className="fg" ref={pane} aria-hidden="true">
      <i className="fg-tint" />
      <i className="g-edge">
        <i />
      </i>
    </span>
  )
}
/** What lies behind the glass. Everything on it is drawn by `children`. */
export function Scene({ light, children }: { light: boolean; children: ReactNode }) {
  useEffect(() => (light ? edgeLight() : undefined), [light])
  return (
    <>
      <div className="scene" aria-hidden="true" />
      {children}
    </>
  )
}
