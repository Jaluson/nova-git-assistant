import { layoutBox } from '@/motion/morph'
import type { Growth } from './growth'

/** Room (px) between a control and the edges of the surface grown out of it, and between a surface and the window. */
const PAD = 6
const EDGE = 4

type Size = { width: number; height: number }
type Box = Size & { left: number; top: number }
export type GrownPlace = {
  /** The side the surface grows towards: `x` is then measured from the right of the window, `y` from the bottom. */
  leftward: boolean
  up: boolean
  x: number
  y: number
  /** How far the control lies inside the surface. */
  insetX: number
  insetY: number
  maxWidth: number
  maxHeight: number
}

/** One axis: from the near edge onwards when there is room, else back from the far edge, else whichever side has more. */
function along(start: number, length: number, size: number, view: number, preferBack: boolean) {
  const near = Math.max(EDGE, start - PAD)
  const far = Math.min(view - EDGE, start + length + PAD)
  const roomOn = view - EDGE - near
  const roomBack = far - EDGE
  const fitsOn = size <= roomOn
  const fitsBack = size <= roomBack
  const back = preferBack ? fitsBack || (!fitsOn && roomBack >= roomOn) : !fitsOn && (fitsBack || roomBack > roomOn)
  return {
    back,
    at: back ? view - far : near,
    inset: Math.max(0, back ? far - start - length : start - near),
    room: back ? roomBack : roomOn,
  }
}

/**
 * Where a surface goes that grows out of `control`: the control lies in one of its corners and stays where it is.
 * Rightwards and downwards unless there is no room, or `leftward` asks for the other side first.
 */
export function placeGrown(control: Box, size: Size, view: Size, leftward = false): GrownPlace {
  const x = along(control.left, control.width, size.width, view.width, leftward)
  const y = along(control.top, control.height, size.height, view.height, false)
  return { leftward: x.back, up: y.back, x: x.at, y: y.at, insetX: x.inset, insetY: y.inset, maxWidth: x.room, maxHeight: y.room }
}

/**
 * Places a floating surface (position: fixed, with a GrowHead in it) over the control it grows out of, and says what
 * that was. The anchored corner is set by `right` and `bottom` where the surface grows leftwards or upwards, so that
 * the control's double stays put however large the surface is at the moment.
 */
export function placeSurface(el: HTMLElement, growth: Growth, { leftward }: { leftward?: boolean } = {}) {
  const { control } = growth
  const box = control.isConnected && control.getClientRects().length ? layoutBox(control) : growth.box
  const s = el.style
  Object.assign(s, { left: '0px', top: '0px', right: 'auto', bottom: 'auto', maxWidth: '', maxHeight: '' })
  delete el.dataset.growLeft
  delete el.dataset.growUp
  s.removeProperty('--grow-x')
  s.removeProperty('--grow-y')
  // What the style sheet allows at most, in px by now; 'none' reads as no limit.
  const cap = parseFloat(getComputedStyle(el).maxHeight) || Infinity
  const size = { width: el.offsetWidth, height: el.offsetHeight }
  const p = placeGrown(box, size, { width: innerWidth, height: innerHeight }, leftward)
  Object.assign(s, {
    left: p.leftward ? 'auto' : p.x + 'px',
    right: p.leftward ? p.x + 'px' : 'auto',
    top: p.up ? 'auto' : p.y + 'px',
    bottom: p.up ? p.y + 'px' : 'auto',
    maxHeight: Math.min(cap, p.maxHeight) + 'px',
  })
  if (size.width > p.maxWidth) s.maxWidth = p.maxWidth + 'px'
  s.setProperty('--grow-x', p.insetX + 'px')
  s.setProperty('--grow-y', p.insetY + 'px')
  if (p.leftward) el.dataset.growLeft = ''
  if (p.up) el.dataset.growUp = ''
  s.visibility = ''
  return { control, origin: box }
}
