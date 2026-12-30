// The lines of a range with merges, and which orders of it can be carried out.
import { expect, test } from 'vitest'
import { lineage, misplaced, type Linked } from '../src/shared/lineage'

const c = (hash: string, ...parents: string[]): Linked => ({ hash, parents })
// a - b - d - m - e, with s on a side from b.
const [a, b, s, d, m, e] = [c('a', 'x'), c('b', 'a'), c('s', 'b'), c('d', 'b'), c('m', 'd', 's'), c('e', 'm')]

test('a line ends at a fork and a new one starts at a merge', () => {
  expect(Object.fromEntries(lineage([a, b, s, d, m, e]))).toEqual({ a: 'a', b: 'a', s: 's', d: 'd', m: 'm', e: 'm' })
  expect([...lineage([{ hash: 'a' }, { hash: 'b' }]).values()]).toEqual(['', ''])
})

test('commits move within their line only, and a merge stays first in its own', () => {
  expect(misplaced([a, b, s, d, m, e])).toBe(-1)
  expect(misplaced([b, a, d, s, m, e])).toBe(-1)
  expect(misplaced([a, s, b, d, m, e])).toBeGreaterThanOrEqual(0)
  expect(misplaced([a, b, s, m, d, e])).toBeGreaterThanOrEqual(0)
  expect(misplaced([a, b, s, d, e, m])).toBeGreaterThanOrEqual(0)
})
