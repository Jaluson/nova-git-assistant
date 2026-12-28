import { expect, it } from 'vitest'
import { blockStarts, visibleRange } from '@/features/history/historyWindow'

it('places each block by the heights of its row and of the heading in front of it', () => {
  // Rows of 40, headings of 26: blocks 0 and 3 start a day.
  const starts = blockStarts([true, false, false, true, false], 40, 26)
  expect(starts).toEqual([0, 66, 106, 146, 212, 252])
  expect(blockStarts([], 40, 26)).toEqual([0])
  // A gap follows each row, heading and the boundary.
  expect(blockStarts([true, false, false], 40, 26, { gap: 2, boundaryAt: 1, boundaryHeight: 22 })).toEqual([0, 70, 136, 178])
})

it('finds the blocks that touch the viewport, widened by the buffer', () => {
  const starts = blockStarts(Array.from({ length: 1000 }, (_, i) => i % 10 === 0), 40, 26)
  const total = starts[1000]
  // Top of the list, no buffer: blocks until one begins below the viewport.
  const [a, b] = visibleRange(starts, 0, 400, 0)
  expect(a).toBe(0)
  expect(starts[b - 1]).toBeLessThan(400)
  expect(starts[b]).toBeGreaterThanOrEqual(400)
  // Mid-list: the first block still reaches into the viewport, the one before it does not.
  const [c, d] = visibleRange(starts, 10_000, 10_400, 0)
  expect(starts[c + 1]).toBeGreaterThan(10_000)
  expect(starts[c]).toBeLessThanOrEqual(10_000)
  expect(starts[d - 1]).toBeLessThan(10_400)
  // The buffer adds blocks on both sides.
  const [e, f] = visibleRange(starts, 10_000, 10_400, 800)
  expect(e).toBeLessThan(c)
  expect(f).toBeGreaterThan(d)
  // Past the end, or before the start, one block is still drawn, and never one that does not exist.
  expect(visibleRange(starts, total + 5000, total + 5400, 0)).toEqual([999, 1000])
  expect(visibleRange(starts, -5000, -4600, 0)).toEqual([0, 1])
  expect(visibleRange([0], 0, 100)).toEqual([0, 0])
})
