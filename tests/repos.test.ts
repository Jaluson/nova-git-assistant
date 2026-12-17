import { expect, test } from 'vitest'
import { activeRepo, byRecent, forgetRepo, visitRepo } from '../src/shared/repos'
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
