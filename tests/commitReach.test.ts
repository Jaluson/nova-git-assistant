import { expect, test } from 'vitest'
import { reachable } from '../src/renderer/src/commitReach'

const c = (hash: string, ...parents: string[]) => ({ hash, parents })

test('reachable follows parents from HEAD through merges, and leaves out other branches', () => {
  // m merges a and b; side is another branch's tip that HEAD does not reach.
  const list = [c('side', 'a'), c('m', 'a', 'b'), c('b', 'root'), c('a', 'root'), c('root')]
  expect([...reachable(list, 'm')].sort()).toEqual(['a', 'b', 'm', 'root'])
  expect(reachable(list, 'side').has('m')).toBe(false)
})

test('reachable keeps a parent that is not loaded, and is empty without a HEAD', () => {
  expect([...reachable([c('x', 'older')], 'x')].sort()).toEqual(['older', 'x'])
  expect(reachable([c('x')], undefined).size).toBe(0)
  // A HEAD missing from the list still counts as itself.
  expect([...reachable([], 'h')]).toEqual(['h'])
})

test('reachable survives a repeated commit without looping', () => {
  expect(reachable([c('a', 'b'), c('b', 'a')], 'a').size).toBe(2)
})
