import { join } from 'node:path'
import { expect, test } from 'vitest'
import { base, repo, cli, run, commit } from '../helpers/branches'


test('compare lists commits on each side since the split and the files the head branch changed', async () => {
  cli(repo, 'switch', '-qc', 'feature')
  commit(repo, 'f.txt', 'one\n')
  commit(repo, 'a.txt', 'changed')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'm.txt', 'main side')
  const c = await run({ op: 'compare', base: 'main', head: 'feature' })
  expect(c.ahead.map((x) => x.subject)).toEqual(['a.txt changed', 'f.txt one\n'.trim()])
  expect(c.behind.map((x) => x.subject)).toEqual(['m.txt main side'])
  expect(c.files.map((f) => [f.path, f.status]).sort()).toEqual([
    ['a.txt', 'M'],
    ['f.txt', 'A'],
  ])
  expect(c.more).toBe(false)
  expect(await run({ op: 'compareDiff', base: 'main', head: 'feature', path: 'f.txt' })).toMatch(/^\+one$/m)
  // Remote branches and HEAD work too; unknown or ambiguous names are refused.
  expect((await run({ op: 'compare', base: 'origin/main', head: 'HEAD' })).ahead).toHaveLength(1)
  cli(repo, 'tag', 'feature')
  await expect(run({ op: 'compare', base: 'main', head: 'feature' })).rejects.toThrow(/同时是分支和标签/)
  await expect(run({ op: 'compare', base: 'main', head: 'nope' })).rejects.toThrow(/找不到/)
  await expect(run({ op: 'compare', base: 'main', head: '--output=x' })).rejects.toThrow()
})

test('deleteBranches removes merged branches and says which it kept: unmerged, checked out, or the current branch', async () => {
  cli(repo, 'branch', 'merged')
  cli(repo, 'switch', '-qc', 'unmerged')
  commit(repo, 'u.txt', 'only here')
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'branch', 'busy')
  cli(repo, 'worktree', 'add', '-q', join(base, 'wt'), 'busy')
  const r = await run({ op: 'deleteBranches', names: ['merged', 'unmerged', 'busy', 'main', 'origin/main'] })
  expect(r).toMatch(/^已删除 1 个分支；未删除：unmerged（未合并/)
  expect(r).toMatch(/busy（已在工作树中检出）/)
  expect(r).toMatch(/main（已在工作树中检出）/)
  expect(r).toMatch(/origin\/main（不是本地分支）/)
  const names = cli(repo, 'branch', '--format=%(refname:short)').split('\n')
  expect(names).toEqual(expect.arrayContaining(['main', 'unmerged', 'busy']))
  expect(names).not.toContain('merged')
  // When nothing can go, the command fails so the user sees why.
  await expect(run({ op: 'deleteBranches', names: ['unmerged'] })).rejects.toThrow(/没有删除任何分支/)
  await expect(run({ op: 'deleteBranches', names: ['bad..name'] })).rejects.toThrow()
})
