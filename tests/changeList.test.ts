import { expect, test } from 'vitest'
import type { Change } from '../src/shared/ipc'
import { changeList } from '../src/renderer/src/features/workspace/changeList'

const change = (path: string, x = '.', y = 'M'): Change => ({ path, x, y, conflict: x === 'U' })

test('filtering limits list actions without changing commit and conflict counts', () => {
  const conflict = change('conflict.txt', 'U', 'U')
  const staged = change('staged.txt', 'M', '.')
  const both = change('SRC/file.ts', 'M', 'M')
  const fresh = change('src/new.ts', '?', '?')
  const list = changeList([conflict, staged, both, fresh, change('other.txt')], 'src/', false)
  expect(list.conflicts).toEqual([conflict])
  expect(list.staged).toEqual([staged, both])
  expect(list.shownConflicts).toEqual([])
  expect(list.shownWork).toEqual([both, fresh])
  expect(list.shownStaged).toEqual([both])
  expect(list.order).toEqual([
    { path: both.path, index: false },
    { path: fresh.path, index: false },
    { path: both.path, index: true },
  ])
})

test('folder navigation and range selection follow the same order, including files in the root', () => {
  const rows = ['a.txt', 'src/b.txt', 'src/sub/c.txt', 'src/d.txt', 'e.txt'].map((path) => change(path))
  const list = changeList(rows, '', true)
  const expected = ['a.txt', 'e.txt', 'src/b.txt', 'src/d.txt', 'src/sub/c.txt']
  expect(list.shownWork.map((c) => c.path)).toEqual(expected)
  expect(list.order.map((c) => c.path)).toEqual(expected)
  expect(changeList(rows, '', false).shownWork).toEqual(rows)
  expect(changeList(rows, 'missing', true).order).toEqual([])
})
