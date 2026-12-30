import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, commit } from '../helpers/menu-ops'

test('resetTo keeps the changes of the commits it leaves behind, pushed ones too', async () => {
  const pushed = cli(repo, 'rev-parse', 'HEAD')
  commit(repo, 'b.txt', 'two')
  const second = cli(repo, 'rev-parse', 'HEAD')
  commit(repo, 'c.txt', 'three')
  await run({ op: 'resetTo', hash: second, mode: 'soft' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(second)
  expect(cli(repo, 'status', '--porcelain')).toBe('A  c.txt')
  commit(repo, 'c.txt', 'three')
  await run({ op: 'resetTo', hash: pushed, mode: 'mixed' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(pushed)
  expect(cli(repo, 'status', '--porcelain').split('\n').sort()).toEqual(['?? b.txt', '?? c.txt'])
  expect(existsSync(join(repo, 'c.txt'))).toBe(true)
  // Not to the commit it is already at; past a commit a remote has it goes, and forward again too.
  await expect(run({ op: 'resetTo', hash: pushed, mode: 'soft' })).rejects.toThrow('已经在这个提交')
  cli(repo, 'add', '.')
  cli(repo, 'commit', '-qm', 'more')
  const tip = cli(repo, 'rev-parse', 'HEAD')
  cli(repo, 'push', '-q')
  commit(repo, 'd.txt', 'four')
  await run({ op: 'resetTo', hash: pushed, mode: 'soft' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(pushed)
  cli(repo, 'switch', '-qc', 'other', pushed)
  await run({ op: 'resetTo', hash: tip, mode: 'soft' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(tip)
})

test('resetTo goes back across a merge commit', async () => {
  const start = cli(repo, 'rev-parse', 'HEAD')
  cli(repo, 'switch', '-qc', 'side')
  commit(repo, 's.txt', 'side')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'm.txt', 'main')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  await run({ op: 'resetTo', hash: start, mode: 'soft' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(start)
  expect(cli(repo, 'status', '--porcelain').split('\n').sort()).toEqual(['A  m.txt', 'A  s.txt'])
})

test('merge commits are reverted and picked against their first parent, others need no mainline', async () => {
  cli(repo, 'switch', '-qc', 'side')
  commit(repo, 's.txt', 'side')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'm.txt', 'main')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  const merge = cli(repo, 'rev-parse', 'HEAD')
  await expect(run({ op: 'revert', hash: merge })).rejects.toThrow('指定主线')
  await expect(run({ op: 'revert', hash: merge, mainline: 3 })).rejects.toThrow('没有这个父提交')
  const plain = cli(repo, 'rev-parse', 'HEAD^2')
  await expect(run({ op: 'revert', hash: plain, mainline: 1 })).rejects.toThrow('只有合并提交')
  await run({ op: 'revert', hash: merge, mainline: 1 })
  expect(existsSync(join(repo, 's.txt'))).toBe(false)
  expect(existsSync(join(repo, 'm.txt'))).toBe(true)
  // Picking a merge commit onto a branch that lacks it brings in what it merged, relative to the first parent.
  cli(repo, 'switch', '-qc', 'target', 'HEAD~3')
  await run({ op: 'cherryPick', hash: merge, mainline: 1 })
  expect(existsSync(join(repo, 's.txt'))).toBe(true)
})
