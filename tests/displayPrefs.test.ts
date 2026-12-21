import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  defaultDisplay,
  existingNames,
  parseDisplay,
  patchDisplay,
  pruneDisplay,
  readDisplay,
  saveDisplay,
  uniqueNames,
} from '../src/renderer/src/history/displayPrefs'
import { blank, buildActive, savedFilters } from '../src/renderer/src/history/filters'

const data = new Map<string, string>()
beforeEach(() => {
  data.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('reads defaults when nothing or garbage is stored', () => {
  expect(readDisplay('r')).toEqual(defaultDisplay)
  data.set('nova:display:r', '{broken')
  expect(readDisplay('r')).toEqual(defaultDisplay)
  data.set('nova:display:r', '[1,2]')
  expect(readDisplay('r')).toEqual(defaultDisplay)
})

it('validates every field on its own', () => {
  const got = parseDisplay({
    dimOthers: true,
    firstParent: 'yes',
    collapse: 1,
    hidden: ['a', 3, 'a', ''],
    favorite: 'main',
    density: 'huge',
  })
  expect(got).toEqual({ ...defaultDisplay, dimOthers: true, hidden: ['a'] })
  expect(parseDisplay({ density: 'compact' }).density).toBe('compact')
})

it('saves per repository and reads it back', () => {
  saveDisplay('one', { ...defaultDisplay, density: 'comfortable', favorite: ['main'] })
  expect(readDisplay('one')).toMatchObject({ density: 'comfortable', favorite: ['main'] })
  expect(readDisplay('two')).toEqual(defaultDisplay)
})

it('removes duplicates and names that no longer exist', () => {
  expect(uniqueNames(['a', 'b', 'a'])).toEqual(['a', 'b'])
  expect(uniqueNames('a')).toEqual([])
  expect(existingNames(['a', 'gone', 'a', 'b'], ['a', 'b', 'c'])).toEqual(['a', 'b'])
  const prefs = { ...defaultDisplay, hidden: ['a', 'gone'], favorite: ['b'] }
  expect(pruneDisplay(prefs, ['a', 'b'])).toEqual({ ...prefs, hidden: ['a'] })
  const same = { ...defaultDisplay, hidden: ['a'] }
  expect(pruneDisplay(same, ['a'])).toBe(same)
})

it('hiding a branch removes it from the favorites', () => {
  const prev = { ...defaultDisplay, favorite: ['a', 'b'] }
  expect(patchDisplay(prev, { hidden: ['a', 'a'] })).toMatchObject({ hidden: ['a'], favorite: ['b'] })
})

it('reads saved filters field by field, old storage included', () => {
  expect(savedFilters('r')).toEqual(blank)
  data.set('nova:history:r', JSON.stringify({ query: 'x', author: 5, days: 7, current: true }))
  expect(savedFilters('r')).toEqual({ ...blank, query: 'x', days: 7, current: true })
  data.set('nova:history:r', JSON.stringify({ scope: 'code', regex: true, caseSensitive: 'no' }))
  expect(savedFilters('r')).toEqual({ ...blank, scope: 'code', regex: true })
  data.set('nova:history:r', JSON.stringify({ scope: 'other', regex: 1 }))
  expect(savedFilters('r')).toEqual(blank)
})

it('builds a chip per active filter', () => {
  expect(buildActive(blank)).toEqual([])
  expect(buildActive({ ...blank, scope: 'code', regex: true, caseSensitive: true }).map((a) => a.name)).toEqual([])
  const names = buildActive({ ...blank, query: 'x', scope: 'code', regex: true, caseSensitive: true, author: 'a', path: 'p', days: 7, current: true }, ['m']).map((a) => a.name)
  expect(names).toEqual(['模式', '正则', '大小写', '作者', '路径', '时间', '范围', '分支'])
})
