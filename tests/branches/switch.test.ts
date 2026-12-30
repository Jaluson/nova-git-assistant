import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, commit } from '../helpers/branches'


test('switching with stash leaves every change, untracked files too, in the stash; a failed switch puts them back', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'a.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  writeFileSync(join(repo, 'a.txt'), 'local edit')
  writeFileSync(join(repo, 'new.txt'), 'untracked')
  // A plain switch refuses: the edit would be overwritten.
  await expect(run({ op: 'switch', name: 'topic' })).rejects.toThrow()
  await run({ op: 'switch', name: 'topic', stash: true })
  expect(cli(repo, 'branch', '--show-current')).toBe('topic')
  expect(cli(repo, 'status', '--porcelain')).toBe('')
  expect(cli(repo, 'stash', 'list', '--format=%s')).toMatch(/切换到 topic 前自动储藏（来自 main）/)
  // Back on main the stash restores the work.
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'stash', 'pop', '-q')
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('local edit')
  writeFileSync(join(repo, 'a.txt'), 'edit again')
  await expect(run({ op: 'switch', name: 'missing', stash: true })).rejects.toThrow()
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('edit again')
  expect(cli(repo, 'stash', 'list')).toBe('')
})

test('branches carry the subject and author of their tip', async () => {
  const s = await run({ op: 'status' })
  expect(s.branches.find((b) => b.name === 'main' && !b.remote)).toMatchObject({ subject: 'a.txt one', author: 'T' })
})

test('history limited to chosen branches shows only their commits, and refuses names that are ambiguous', async () => {
  cli(repo, 'switch', '-qc', 'left')
  commit(repo, 'l.txt', 'left')
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'switch', '-qc', 'right')
  commit(repo, 'r.txt', 'right')
  cli(repo, 'switch', '-q', 'main')
  const subjects = async (refs: string[]) => (await run({ op: 'history', skip: 0, query: '', refs })).map((c) => c.subject)
  expect(await subjects(['left'])).toEqual(['l.txt left', 'a.txt one'])
  expect(await subjects(['left', 'right'])).toEqual(expect.arrayContaining(['l.txt left', 'r.txt right']))
  expect(await subjects(['right'])).not.toContain('l.txt left')
  cli(repo, 'tag', 'left')
  await expect(run({ op: 'history', skip: 0, query: '', refs: ['left'] })).rejects.toThrow(/同时是分支和标签/)
})
