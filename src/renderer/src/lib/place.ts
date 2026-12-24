/** Where a floating card or hint goes, next to what it explains and inside the window. */

/** Room between a floating layer and what it opens beside, so that the two read as separate sheets. */
export const GAP = 8
export const EDGE = 8

type Size = { width: number; height: number }
export type Place = {
  left: number
  top: number
  /** The side of the anchor it lies on. */
  side: 'left' | 'right' | 'top' | 'bottom'
  /** Its point nearest the anchor, so that it grows out of it. */
  origin: string
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/** To the right of `anchor` when there is room, else to the left; nothing when neither side has any. */
export function placeBeside(anchor: DOMRect, size: Size): Place | undefined {
  const room = (side: 'right' | 'left') => (side === 'right' ? innerWidth - anchor.right : anchor.left) - GAP - EDGE
  const side = room('right') >= size.width ? 'right' : room('left') >= size.width ? 'left' : undefined
  if (!side) return
  const top = clamp(anchor.top, EDGE, innerHeight - size.height - EDGE)
  const left = side === 'right' ? anchor.right + GAP : anchor.left - GAP - size.width
  const y = clamp(anchor.top + anchor.height / 2 - top, 0, size.height)
  return { left, top, side, origin: `${side === 'right' ? 'left' : 'right'} ${y}px` }
}

/** Below `anchor`, or above when `below` is false (by default, when it does not fit below); centred on it unless `left` says where. */
export function placeAlong(
  anchor: DOMRect,
  size: Size,
  below = anchor.bottom + GAP + size.height + EDGE <= innerHeight,
  left = anchor.left + anchor.width / 2 - size.width / 2,
): Place {
  const top = clamp(below ? anchor.bottom + GAP : anchor.top - GAP - size.height, EDGE, innerHeight - size.height - EDGE)
  const x = clamp(left, EDGE, innerWidth - size.width - EDGE)
  const at = clamp(anchor.left + anchor.width / 2 - x, 0, size.width)
  return { left: x, top, side: below ? 'bottom' : 'top', origin: `${at}px ${below ? 'top' : 'bottom'}` }
}

/** Beside `anchor`; where the window is too narrow for that, below it, or above when that side has more room. */
export function placeCard(anchor: DOMRect, size: Size): Place {
  return placeBeside(anchor, size) ?? placeAlong(anchor, size, innerHeight - anchor.bottom >= anchor.top, anchor.left)
}
