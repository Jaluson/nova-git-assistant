import { describe, expect, test } from 'vitest'
import {
  addIgnore,
  ageMix,
  ageRatios,
  clickSelection,
  isGroupStart,
  lineGroups,
  lineRange,
  MAX_IGNORE,
  mergeGroups,
  parseIgnore,
  removeIgnore,
  ROW_H,
  visibleRows,
} from '../src/renderer/src/history/blameModel'
import type { BlameCommit, BlameGroup } from '../src/shared/ipc'

const h = (n: number) => n.toString(16).padStart(40, '0')
const g = (hash: string, start: number, count: number): BlameGroup => ({ hash, start, count, origStart: start, origPath: 'a' })
const c = (hash: string, date: string, uncommitted = false): BlameCommit => ({
  hash,
  author: 'a',
  date,
  summary: 's',
  ...(uncommitted && { uncommitted }),
})

describe('groups', () => {
  test('merges neighbours of the same commit, not across a gap or another commit', () => {
    const merged = mergeGroups([g('a', 1, 2), g('a', 3, 1), g('b', 4, 2), g('a', 6, 1), g('a', 8, 1)])
    expect(merged.map((x) => [x.hash, x.start, x.count])).toEqual([
      ['a', 1, 3],
      ['b', 4, 2],
      ['a', 6, 1],
      ['a', 8, 1],
    ])
  })
  test('does not change its input and drops empty groups', () => {
    const input = [g('a', 1, 1), g('a', 2, 1), g('b', 3, 0)]
    mergeGroups(input)
    expect(input[0].count).toBe(1)
    expect(mergeGroups(input)).toHaveLength(1)
  })
  test('maps lines to groups', () => {
    const groups = [g('a', 1, 2), g('b', 3, 1)]
    const map = lineGroups(groups, 4)
    expect([...map]).toEqual([0, 0, 1, -1])
    expect(isGroupStart(groups, map, 1)).toBe(true)
    expect(isGroupStart(groups, map, 2)).toBe(false)
    expect(isGroupStart(groups, map, 4)).toBe(false)
  })
})

describe('age', () => {
  test('ranks by date and puts uncommitted lines newest', () => {
    const r = ageRatios({
      a: c('a', '2020-01-01T00:00:00Z'),
      b: c('b', '2021-01-01T00:00:00Z'),
      c: c('c', '2030-01-01T00:00:00Z'),
      w: c('w', '', true),
    })
    expect(r.get('a')).toBe(0)
    expect(r.get('b')).toBe(0.5)
    expect(r.get('c')).toBe(1)
    expect(r.get('w')).toBe(1)
  })
  test('a single commit is the newest; mix stays within bounds', () => {
    expect(ageRatios({ a: c('a', '2020-01-01T00:00:00Z') }).get('a')).toBe(1)
    expect(ageMix(-1)).toBe(18)
    expect(ageMix(2)).toBe(90)
    expect(ageMix(0.5)).toBeGreaterThan(ageMix(0.1))
  })
})

describe('selection', () => {
  test('orders and clamps', () => {
    expect(lineRange(5, 2, 10)).toEqual({ from: 2, to: 5 })
    expect(lineRange(0, 99, 10)).toEqual({ from: 1, to: 10 })
    expect(lineRange(1, 1, 0)).toBeUndefined()
  })
  test('shift extends from the anchor, a plain click restarts', () => {
    const first = clickSelection(undefined, 4, false, 20)
    expect(first).toEqual({ anchor: 4, range: { from: 4, to: 4 } })
    expect(clickSelection(first.anchor, 9, true, 20).range).toEqual({ from: 4, to: 9 })
    expect(clickSelection(first.anchor, 2, true, 20).range).toEqual({ from: 2, to: 4 })
    expect(clickSelection(first.anchor, 9, false, 20)).toEqual({ anchor: 9, range: { from: 9, to: 9 } })
    expect(clickSelection(undefined, 3, true, 20).range).toEqual({ from: 3, to: 3 })
  })
})

describe('visible rows', () => {
  test('windows 10k lines', () => {
    const v = visibleRows(ROW_H * 5000, 600, 10000, 10)
    expect(v.first).toBe(4990)
    expect(v.last - v.first).toBeLessThan(60)
    expect(visibleRows(0, 600, 5, 10)).toEqual({ first: 0, last: 5 })
  })
})

describe('ignore list', () => {
  test('keeps only well-formed, unique hashes', () => {
    expect(parseIgnore([h(1), h(1), 'xyz', 5, null, 'A'.repeat(40), h(3)])).toEqual([h(1), h(3)])
    expect(parseIgnore('nope')).toEqual([])
    expect(parseIgnore({ 0: h(1) })).toEqual([])
  })
  test('accepts sha-256 length', () => {
    expect(parseIgnore(['a'.repeat(64)])).toEqual(['a'.repeat(64)])
  })
  test('caps at the protocol limit', () => {
    const many = Array.from({ length: 150 }, (_, i) => h(i + 1))
    expect(parseIgnore(many)).toHaveLength(MAX_IGNORE)
    expect(addIgnore(many.slice(0, MAX_IGNORE), h(999))).toHaveLength(MAX_IGNORE)
  })
  test('adds and removes', () => {
    const list = addIgnore([], h(1))
    expect(addIgnore(list, h(1))).toEqual([h(1)])
    expect(addIgnore(list, 'bad')).toEqual([h(1)])
    expect(removeIgnore(addIgnore(list, h(2)), h(1))).toEqual([h(2)])
  })
})
