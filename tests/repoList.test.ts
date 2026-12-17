import { expect, it } from 'vitest'
import { arrange, duplicateNames, match, parentFolder, summarize } from '../src/renderer/src/repoList'
import type { Repo, Status } from '../src/shared/ipc'

const repo = (name: string, star = false, path = `C:\\code\\${name}`): Repo => ({ id: name + path, name, path, star })

it('matches name before path before scattered letters, and rejects misses', () => {
  expect(match('', 'nova', 'C:\\x')).toBe(0)
  expect(match('nova', 'nova-git', 'C:\\x')).toBe(0)
  expect(match('git', 'nova-git', 'C:\\x')).toBe(1)
  expect(match('work', 'nova', 'C:\\work\\nova')).toBe(2)
  expect(match('ng', 'nova-git', 'C:\\x')).toBe(3)
  expect(match('zzz', 'nova', 'C:\\x')).toBe(-1)
})

it('puts starred repositories first and the current one first within its section', () => {
  const repos = [repo('a'), repo('b', true), repo('c'), repo('d', true)]
  const sections = arrange(repos, '', repos[3].id)
  expect(sections.map((s) => s.title)).toEqual(['收藏', '最近仓库'])
  expect(sections[0].repos.map((r) => r.name)).toEqual(['d', 'b'])
  expect(sections[1].repos.map((r) => r.name)).toEqual(['a', 'c'])
})

it('ranks search results by match quality and omits empty sections', () => {
  const repos = [repo('xnova'), repo('nova'), repo('other')]
  const sections = arrange(repos, 'nova')
  expect(sections).toHaveLength(1)
  expect(sections[0].repos.map((r) => r.name)).toEqual(['nova', 'xnova'])
  expect(arrange(repos, 'zzz')).toEqual([])
})

it('finds duplicate names and parent folders', () => {
  expect([...duplicateNames([repo('a'), repo('a', false, 'D:\\a'), repo('b')])]).toEqual(['a'])
  expect(parentFolder('C:\\code\\nova')).toBe('C:\\code')
})

it('summarizes status into counts', () => {
  const status = {
    branch: 'main',
    detached: false,
    ahead: 2,
    behind: 1,
    changes: [{ conflict: true }, { conflict: false }],
  } as unknown as Status
  expect(summarize(status)).toEqual({ branch: 'main', detached: false, changes: 2, conflicts: 1, ahead: 2, behind: 1 })
})
