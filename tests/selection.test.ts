import { expect, it } from 'vitest'
import { clickPicks, currentOf, inListOrder, noPicks, prunePicks, togglePick, type PickState } from '../src/renderer/src/history/selection'

const order = ['a', 'b', 'c', 'd', 'e', 'f']
const click = (prev: PickState, hash: string, mods: { ctrl?: boolean; shift?: boolean }, focus: string) =>
  clickPicks(prev, order, hash, mods, focus)

it('a plain click picks nothing and moves the anchor', () => {
  expect(click({ anchor: 'a', picked: ['a', 'b'] }, 'c', {}, 'a')).toEqual({ anchor: 'c', picked: [] })
})

it('ctrl adds the focused commit first, then toggles', () => {
  const one = click(noPicks, 'c', { ctrl: true }, 'a')
  expect(one.picked).toEqual(['a', 'c'])
  expect(click(one, 'c', { ctrl: true }, 'c').picked).toEqual(['a'])
  // Nothing focused or a focus the list no longer has: only the clicked commit.
  expect(click(noPicks, 'b', { ctrl: true }, '').picked).toEqual(['b'])
  expect(click(noPicks, 'b', { ctrl: true }, 'gone').picked).toEqual(['b'])
})

it('shift picks the run from the anchor in list order, either direction', () => {
  const down = click({ anchor: 'b', picked: [] }, 'e', { shift: true }, 'b')
  expect(down).toEqual({ anchor: 'b', picked: ['b', 'c', 'd', 'e'] })
  const up = click({ anchor: 'e', picked: [] }, 'c', { shift: true }, 'e')
  expect(up.picked).toEqual(['c', 'd', 'e'])
  // A second shift click re-draws the run from the same anchor.
  expect(click(down, 'c', { shift: true }, 'e').picked).toEqual(['b', 'c'])
})

it('shift without an anchor starts at the focused commit; without either it is a plain click', () => {
  expect(click(noPicks, 'd', { shift: true }, 'b').picked).toEqual(['b', 'c', 'd'])
  expect(click(noPicks, 'd', { shift: true }, '')).toEqual({ anchor: 'd', picked: [] })
  // An anchor that left the list falls back to the focus.
  expect(click({ anchor: 'gone', picked: [] }, 'c', { shift: true }, 'a').picked).toEqual(['a', 'b', 'c'])
})

it('x flips one commit without involving the focus', () => {
  const one = togglePick(noPicks, 'c')
  expect(one.picked).toEqual(['c'])
  expect(togglePick(togglePick(one, 'a'), 'c').picked).toEqual(['a'])
})

it('lists picks in list order whatever order they were made in', () => {
  expect(inListOrder(order, ['e', 'a', 'c'])).toEqual(['a', 'c', 'e'])
  // A run that spans rows a window does not render is still the whole run: the model knows the list, not the DOM.
  const long = Array.from({ length: 1000 }, (_, i) => 'h' + i)
  expect(clickPicks({ anchor: 'h10', picked: [] }, long, 'h900', { shift: true }, 'h10').picked).toHaveLength(891)
})

it('drops picks of commits the list no longer has, and keeps the same state when none go', () => {
  const state = { anchor: 'c', picked: ['a', 'c', 'x'] }
  expect(prunePicks(state, new Set(order))).toEqual({ anchor: 'c', picked: ['a', 'c'] })
  expect(prunePicks({ anchor: 'x', picked: ['a'] }, new Set(order))).toEqual({ anchor: '', picked: ['a'] })
  const same = { anchor: 'a', picked: ['a', 'b'] }
  expect(prunePicks(same, new Set(order))).toBe(same)
  // Another page appended: nothing is lost.
  expect(prunePicks(same, new Set([...order, 'g']))).toBe(same)
})

it('acts on the picks, or on the focused commit when nothing is picked', () => {
  expect(currentOf(['b', 'd'], 'a')).toEqual(['b', 'd'])
  expect(currentOf([], 'a')).toEqual(['a'])
  expect(currentOf([], '')).toEqual([])
})
