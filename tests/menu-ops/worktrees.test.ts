import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { base, repo, cli, run, commit } from '../helpers/menu-ops'

test('a branch or worktree can start at a commit hash', async () => {
  const first = cli(repo, 'rev-parse', 'HEAD')
  commit(repo, 'b.txt', 'two')
  await run({ op: 'create', name: 'from-hash', from: first })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(first)
  const path = join(base, 'repo-hash')
  await run({ op: 'worktreeAdd', path, branch: 'wt-hash', create: true, from: first })
  expect(cli(path, 'rev-parse', 'HEAD')).toBe(first)
  await expect(run({ op: 'worktreeAdd', path: join(base, 'x'), branch: 'x', create: true, from: 'e'.repeat(40) })).rejects.toThrow('找不到')
})

test('worktrees can be locked, unlocked and moved; the main, current and locked ones cannot be moved', async () => {
  const path = join(base, 'repo-topic')
  await run({ op: 'worktreeAdd', path, branch: 'topic', create: true })
  await expect(run({ op: 'worktreeLock', path: repo })).rejects.toThrow('主工作树')
  await expect(run({ op: 'worktreeUnlock', path })).rejects.toThrow('没有锁定')
  await run({ op: 'worktreeLock', path, reason: 'on a USB drive' })
  expect((await run({ op: 'status' })).worktrees.find((w) => w.path === path)?.locked).toBe('on a USB drive')
  await expect(run({ op: 'worktreeLock', path })).rejects.toThrow('已经锁定')
  const moved = join(base, 'moved')
  await expect(run({ op: 'worktreeMove', path, to: moved })).rejects.toThrow('已锁定')
  await run({ op: 'worktreeUnlock', path })
  await expect(run({ op: 'worktreeMove', path, to: join(repo, 'inside') })).rejects.toThrow('不能放在当前仓库')
  await expect(run({ op: 'worktreeMove', path, to: 'relative' })).rejects.toThrow('完整路径')
  await expect(run({ op: 'worktreeMove', path: repo, to: moved })).rejects.toThrow('主工作树')
  await run({ op: 'worktreeMove', path, to: moved })
  expect(existsSync(join(moved, 'a.txt'))).toBe(true)
  expect(existsSync(path)).toBe(false)
  expect((await run({ op: 'status' })).worktrees.map((w) => w.path)).toContain(moved)
  // The tree in use cannot be moved from itself.
  await expect(run({ op: 'worktreeMove', path: moved, to: join(base, 'again') }, moved)).rejects.toThrow('正在使用')
})

test('repair finds a worktree whose folder was moved by hand, and refuses a path that is not a folder', async () => {
  const path = join(base, 'repo-topic')
  await run({ op: 'worktreeAdd', path, branch: 'topic', create: true })
  const elsewhere = join(base, 'elsewhere')
  renameSync(path, elsewhere)
  const before = (await run({ op: 'status' })).worktrees.find((w) => w.branch === 'topic')
  expect(before?.prunable).toBeTruthy()
  await expect(run({ op: 'worktreeRepair', path: join(base, 'missing') })).rejects.toThrow('目录不存在')
  await expect(run({ op: 'worktreeRepair', path: 'relative' })).rejects.toThrow('完整路径')
  await run({ op: 'worktreeRepair', path: elsewhere })
  const after = (await run({ op: 'status' })).worktrees.find((w) => w.branch === 'topic')
  expect(after?.path).toBe(elsewhere)
  expect(after?.prunable).toBeUndefined()
  // Without a path it only repairs the links it can find itself, and does no harm.
  await run({ op: 'worktreeRepair' })
})
