import { expect, test } from 'vitest'
import { config, type Settings } from '../src/shared/ipc'
import { closeSpace, hiddenBehind, reopenSpaces } from '../src/shared/workspaces'

const repo = (id: string, group?: string, opened?: number) => ({ id, name: id, path: 'C:\\' + id, star: false, group, opened })
const settings = (repos: Settings['repos'], active: string, tabs: string[]): Settings =>
  config.parse({ prefs: { theme: 'system', font: 13, left: 240, middle: 360 }, git: '', repos, active, tabs, width: 1, height: 1 })
// Strip order: the default workspace, then 甲, then 乙.
const three = () => [repo('a'), repo('b', '甲', 1), repo('c', '甲', 2), repo('d', '乙')]

test('closing the workspace on screen shows the one to its right, else to its left, and keeps every repository', () => {
  const s = settings(three(), 'b', ['a', 'b'])
  closeSpace(s, '甲')
  expect(s.closedSpaces).toEqual(['甲'])
  expect([s.active, s.tabs]).toEqual(['d', ['a', 'd']])
  expect(s.repos).toHaveLength(4)
  closeSpace(s, '乙')
  expect([s.active, s.tabs]).toEqual(['a', ['a']])
})

test('closing another workspace leaves the screen as it is, and closing the last one leaves none open', () => {
  const s = settings(three(), 'a', ['a', 'b', 'c'])
  closeSpace(s, '甲')
  expect([s.active, s.tabs]).toEqual(['a', ['a']])
  closeSpace(s, '乙')
  closeSpace(s, '')
  expect([s.active, s.tabs]).toEqual([undefined, []])
  expect(hiddenBehind(s)).toBeUndefined()
  expect(() => closeSpace(s, '没有')).toThrow()
})

test('a closed tab comes back with its repository on screen', () => {
  const s = settings(three(), 'a', ['a'])
  closeSpace(s, '甲')
  s.active = 'c'
  s.tabs = ['a', 'c']
  expect(hiddenBehind(s)).toBe('甲')
  reopenSpaces(s, [hiddenBehind(s)!])
  expect(s.closedSpaces).toEqual([])
  expect(hiddenBehind(s)).toBeUndefined()
})
