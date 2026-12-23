import { expect, it } from 'vitest'
import { pickHeld, recentCache } from '../src/renderer/src/held'

it('shows the last value while the next one loads, until the wait runs out', () => {
  const last = { value: 'old' }
  expect(pickHeld<string | undefined>(undefined, true, last, false)).toEqual({ value: 'old', held: true })
  expect(pickHeld<string | undefined>(undefined, true, last, true)).toEqual({ value: undefined, held: false })
})

it('shows a loaded value at once, whatever came before', () => {
  expect(pickHeld('new', false, { value: 'old' }, false)).toEqual({ value: 'new', held: false })
  expect(pickHeld('new', false, { value: 'old' }, true)).toEqual({ value: 'new', held: false })
})

it('has nothing to hold on the first load, but keeps an empty value that was loaded', () => {
  expect(pickHeld<string | undefined>(undefined, true, undefined, false)).toEqual({ value: undefined, held: false })
  expect(pickHeld<string | undefined>('x', true, { value: undefined }, false)).toEqual({ value: undefined, held: true })
})

it('drops the entry written longest ago once the cache is full', () => {
  const cache = recentCache<number>(2)
  cache.set('a', 1)
  cache.set('b', 2)
  cache.set('a', 3)
  cache.set('c', 4)
  expect([cache.get('a'), cache.has('b'), cache.get('c')]).toEqual([3, false, 4])
})
