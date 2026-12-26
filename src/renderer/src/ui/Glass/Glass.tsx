import { type ReactNode, useEffect } from 'react'
import { edgeLight, lens, pane, prepareGlass } from './place'
import './Glass.css'

/**
 * The glass of a panel: the first child of an element with `data-glass="thin"` (bars, the sidebar) or `"thick"`
 * (whatever is read), which must not scroll itself.
 */
export function Glass() {
  return (
    <span className="g" ref={pane} aria-hidden="true">
      <i className="g-pic" />
      <i className="g-rim">
        <i />
      </i>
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
    <span className="fg" ref={lens} aria-hidden="true">
      <i className="fg-tint" />
      <i className="g-edge">
        <i />
      </i>
      <i className="fg-sheen">
        <i />
      </i>
    </span>
  )
}
/** What lies behind the glass. Everything on it is drawn by `children`. */
export function Scene({ light, children }: { light: boolean; children: ReactNode }) {
  useEffect(prepareGlass, [])
  useEffect(() => (light ? edgeLight() : undefined), [light])
  return (
    <>
      <div className="scene" aria-hidden="true">
        <i />
        <i className="scene-edge" />
      </div>
      {children}
    </>
  )
}
