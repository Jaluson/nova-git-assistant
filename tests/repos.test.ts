import { expect, test } from 'vitest'
import { activeRepo, byRecent, closeTab, forgetRepo, moveTab, openTabs, visitRepo } from '../src/shared/repos'
import { config, type Settings } from '../src/shared/ipc'

const repo = (id: string, opened?: number) => ({ id, name: id, path: 'C:\\' + id, star: false, opened })
const settings = (repos: Settings['repos'], active?: string): Settings =>
  config.parse({ prefs: { theme: 'system', font: 13, left: 240, middle: 360 }, git: '', repos, active, width: 1, height: 1 })

test('a config from before the active field opens its first repository and keeps its order as recency', () => {
  const old = config.parse({
    prefs: { theme: 'system', font: 13, left: 240, middle: 360 },
    git: '',
    repos: [{ id: 'a', name: 'a', path: 'a', star: false }, { id: 'b', name: 'b', path: 'b', star: false }],
    width: 1,
    height: 1,
  })
  expect(activeRepo(old)?.id).toBe('a')
  expect(byRecent(old.repos).map((r) => r.id)).toEqual(['a', 'b'])
})

test('opening a repository makes it active and most recent without moving it in the list', () => {
  const s = settings([repo('a', 5), repo('b'), repo('c', 9)], 'a')
  visitRepo(s, 'b', 3)
  expect(s.repos.map((r) => r.id)).toEqual(['a', 'b', 'c'])
  expect(activeRepo(s)?.id).toBe('b')
  // The clock may be behind the newest stamp; the visit still sorts first.
  expect(byRecent(s.repos).map((r) => r.id)).toEqual(['b', 'c', 'a'])
  visitRepo(s, 'a', 3)
  visitRepo(s, 'c', 3)
  expect(byRecent(s.repos).map((r) => r.id)).toEqual(['c', 'a', 'b'])
  expect(() => visitRepo(s, 'gone', 1)).toThrow()
})

test('forgetting the open repository opens the most recent remaining one', () => {
  const s = settings([repo('a', 1), repo('b', 3), repo('c', 2)], 'b')
  forgetRepo(s, 'b')
  expect(s.repos.map((r) => r.id)).toEqual(['a', 'c'])
  expect(s.active).toBe('c')
  forgetRepo(s, 'a')
  expect(s.active).toBe('c')
  forgetRepo(s, 'c')
  expect(activeRepo(s)).toBeUndefined()
})

const tabs = (s: Settings) => openTabs(s).map((r) => r.id)

test('a config from before there were tabs has its open repository as the only tab', () => {
  expect(tabs(settings([repo('a'), repo('b')], 'b'))).toEqual(['b'])
  expect(tabs(settings([repo('a'), repo('b')]))).toEqual(['a'])
  expect(tabs(settings([]))).toEqual([])
})

test('visiting opens one tab per repository, at the end', () => {
  const s = settings([repo('a'), repo('b'), repo('c')], 'a')
  visitRepo(s, 'c', 1)
  visitRepo(s, 'b', 2)
  visitRepo(s, 'c', 3)
  expect(tabs(s)).toEqual(['a', 'c', 'b'])
  expect(activeRepo(s)?.id).toBe('c')
})

test('removed and repeated ids in the saved tabs are left out', () => {
  const s = { ...settings([repo('a'), repo('b')], 'gone'), tabs: ['gone', 'b', 'a', 'b'] }
  expect(tabs(s)).toEqual(['b', 'a'])
  expect(activeRepo(s)?.id).toBe('b')
})

test('closing the open tab shows the one to its right, else to its left, else none', () => {
  const s = { ...settings([repo('a'), repo('b'), repo('c')], 'b'), tabs: ['a', 'b', 'c'] }
  closeTab(s, 'b')
  expect([tabs(s), s.active]).toEqual([['a', 'c'], 'c'])
  closeTab(s, 'c')
  expect([tabs(s), s.active]).toEqual([['a'], 'a'])
  closeTab(s, 'a')
  expect(tabs(s)).toEqual([])
  expect(activeRepo(s)).toBeUndefined()
  expect(s.repos).toHaveLength(3)
})

test('closing a tab in the background, or one that is not open, keeps the open one', () => {
  const s = { ...settings([repo('a'), repo('b'), repo('c')], 'b'), tabs: ['a', 'b'] }
  closeTab(s, 'a')
  closeTab(s, 'c')
  expect([tabs(s), s.active]).toEqual([['b'], 'b'])
})

test('a moved tab lands at the position asked for and the open one stays open', () => {
  const s = { ...settings([repo('a'), repo('b'), repo('c')], 'b'), tabs: ['a', 'b', 'c'] }
  moveTab(s, 'a', 2)
  expect(tabs(s)).toEqual(['b', 'c', 'a'])
  moveTab(s, 'a', 0)
  moveTab(s, 'b', 99)
  expect([tabs(s), s.active]).toEqual([['a', 'c', 'b'], 'b'])
  closeTab(s, 'c')
  expect(() => moveTab(s, 'c', 0)).toThrow()
})

test('forgetting a repository closes its tab', () => {
  const s = { ...settings([repo('a', 9), repo('b'), repo('c')], 'b'), tabs: ['b', 'c'] }
  forgetRepo(s, 'b')
  expect([tabs(s), s.active]).toEqual([['c'], 'c'])
})
