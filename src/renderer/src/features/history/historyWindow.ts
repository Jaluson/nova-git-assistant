/**
 * Windowing of a long commit list. Every row has the same height, a day heading or the pushed boundary adds a fixed one,
 * so where a row sits is known without measuring it, and only the rows near the viewport need to exist.
 */

/** Lists up to this long are drawn whole; windowing only starts above it. */
export const WINDOW_MIN = 300
/** Pixels of rows kept above and below the viewport, so scrolling and arrow keys never reach an unrendered row. */
export const WINDOW_BUFFER = 800

/**
 * Where each block (a row with what stands in front of it: a day heading, the pushed boundary) begins, and the total.
 * `starts[i]` is the top of block `i`; `heading[i]` says block `i` has a heading, and block `boundaryAt` has the boundary.
 * Each of these is followed by the list's `gap`, so `starts[count]` is the whole height and one gap more.
 */
export function blockStarts(
  heading: readonly boolean[],
  rowHeight: number,
  headingHeight: number,
  { gap = 0, boundaryAt = -1, boundaryHeight = 0 } = {},
): number[] {
  const starts = new Array<number>(heading.length + 1)
  let y = 0
  for (let i = 0; i < heading.length; i++) {
    starts[i] = y
    y += rowHeight + gap + (heading[i] ? headingHeight + gap : 0) + (i === boundaryAt ? boundaryHeight + gap : 0)
  }
  starts[heading.length] = y
  return starts
}

/**
 * The blocks `[first, end)` that touch the span from `top` to `bottom` (pixels from the top of the list),
 * widened by `buffer` on both sides. Always at least one block when there are any.
 */
export function visibleRange(
  starts: readonly number[],
  top: number,
  bottom: number,
  buffer = WINDOW_BUFFER,
): [number, number] {
  const count = starts.length - 1
  if (count <= 0) return [0, 0]
  const from = top - buffer
  const to = bottom + buffer
  // First block whose end is below `from`.
  let lo = 0
  let hi = count - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid + 1] > from) hi = mid
    else lo = mid + 1
  }
  const first = lo
  // First block that begins at or below `to`.
  lo = first
  hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] >= to) hi = mid
    else lo = mid + 1
  }
  return [first, Math.max(lo, first + 1)]
}
