import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git, parseWorktrees } from '../src/main/git'
import type { Command, Result } from '../src/shared/ipc'

let base: string, repo: string, hub: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
function commit(cwd: string, name: string, text: string) {
  writeFileSync(join(cwd, name), text)
  cli(cwd, 'add', '--', name)
  cli(cwd, 'commit', '-qm', `${name} ${text}`)
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-worktree-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  hub = join(base, 'hub.git')
  repo = join(base, 'repo')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  commit(repo, 'a.txt', 'one')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('worktree lists parse in both forms, with locked, prunable, detached and bare entries', () => {
  const fields = [
    ['worktree /repos/app', 'HEAD 1111', 'branch refs/heads/main'],
    ['worktree /repos/app-fix', 'HEAD 2222', 'branch refs/heads/fix/login', 'locked on a USB drive'],
    ['worktree /repos/app-old', 'HEAD 3333', 'detached', 'prunable gitdir file points to non-existent location'],
    ['worktree /repos/app-x', 'HEAD 4444', 'detached', 'locked'],
  ]
  const nul = fields.map((f) => f.join('\0') + '\0').join('\0')
  const newline = fields.map((f) => f.join('\n') + '\n').join('\n')
  for (const list of [parseWorktrees(nul, resolve('/repos/app-fix')), parseWorktrees(newline, resolve('/repos/app-fix'), false)]) {
    expect(list.map((w) => [w.branch, w.main, w.current, w.detached])).toEqual([
      ['main', true, false, false],
      ['fix/login', false, true, false],
      ['', false, false, true],
      ['', false, false, true],
    ])
    expect(list[0].path).toBe(resolve('/repos/app'))
    expect(list[1].locked).toBe('on a USB drive')
    expect(list[2].prunable).toMatch(/non-existent/)
    expect(list[3].locked).toBe('已锁定')
  }
  expect(parseWorktrees('worktree /r/bare.git\0bare\0\0', '/x')[0]).toMatchObject({ bare: true, main: true })
})

test('a new worktree gets a new branch, shows in the status of both trees and is marked current where read', async () => {
  const path = join(base, 'repo-topic')
  await run({ op: 'worktreeAdd', path, branch: 'topic', create: true })
  expect(cli(path, 'branch', '--show-current')).toBe('topic')
  const main = await run({ op: 'status' })
  expect(main.worktrees.map((w) => [w.path, w.branch, w.main, w.current])).toEqual([
    [repo, 'main', true, true],
    [path, 'topic', false, false],
  ])
  const linked = await run({ op: 'status' }, path)
  expect(linked.branch).toBe('topic')
  expect(linked.worktrees.find((w) => w.current)?.path).toBe(path)
  // An existing local branch can be checked out too, but not one that is already out elsewhere.
  cli(repo, 'branch', 'side')
  await run({ op: 'worktreeAdd', path: join(base, 'repo-side'), branch: 'side', create: false })
  expect(cli(join(base, 'repo-side'), 'branch', '--show-current')).toBe('side')
  await expect(run({ op: 'worktreeAdd', path: join(base, 'again'), branch: 'topic', create: false })).rejects.toThrow()
})

test('refs reads branches, remotes and worktrees like status, from either tree, without reading changes', async () => {
  const path = join(base, 'repo-topic')
  await run({ op: 'worktreeAdd', path, branch: 'topic', create: true })
  writeFileSync(join(repo, 'dirty.txt'), 'untracked')
  const main = await run({ op: 'refs' })
  const status = await run({ op: 'status' })
  expect(main.branches).toEqual(status.branches)
  expect(main.remotes).toEqual(status.remotes)
  expect(main.worktrees).toEqual(status.worktrees)
  expect([main.branch, main.detached]).toEqual(['main', false])
  expect(main.branches.filter((b) => !b.remote).map((b) => b.name)).toEqual(['main', 'topic'])
  expect(main.remotes.map((r) => r.name)).toEqual(['origin'])
  expect('changes' in main).toBe(false)
  // Read in the linked worktree: the same branches, and that tree's own branch is the current one.
  const linked = await run({ op: 'refs', cached: true }, path)
  expect([linked.branch, linked.worktrees.find((w) => w.current)?.path]).toEqual(['topic', path])
  expect(linked.branches.map((b) => b.name)).toEqual(main.branches.map((b) => b.name))
  // A detached HEAD has no branch name.
  cli(repo, 'checkout', '-q', '--detach')
  const detached = await run({ op: 'refs' })
  expect([detached.branch, detached.detached]).toEqual(['', true])
})

test('a worktree for a remote branch starts a local branch that tracks it', async () => {
  const other = join(base, 'other')
  cli(base, 'clone', '-q', hub, 'other')
  cli(other, 'switch', '-qc', 'feature')
  commit(other, 'f.txt', 'feature')
  cli(other, 'push', '-q', '-u', 'origin', 'feature')
  cli(repo, 'fetch', '-q')
  const path = join(base, 'repo-feature')
  await run({ op: 'worktreeAdd', path, branch: 'feature', create: true, from: 'origin/feature' })
  expect(cli(path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/feature')
  expect(existsSync(join(path, 'f.txt'))).toBe(true)
})

test('worktree paths must be absolute, outside the repository, with an existing parent and no files', async () => {
  const add = (path: string, branch = 'x', create = true) => run({ op: 'worktreeAdd', path, branch, create })
  await expect(add('relative/dir')).rejects.toThrow('请填写工作树的完整路径')
  await expect(add(join(repo, 'nested'))).rejects.toThrow('工作树不能放在当前仓库的目录里')
  await expect(add(repo)).rejects.toThrow('工作树不能放在当前仓库的目录里')
  await expect(add(join(base, 'missing', 'dir'))).rejects.toThrow('上级目录不存在')
  mkdirSync(join(base, 'full'))
  writeFileSync(join(base, 'full', 'keep.txt'), 'mine')
  await expect(add(join(base, 'full'))).rejects.toThrow('目标目录已存在且不为空')
  await expect(add(join(base, 'dup'), 'main')).rejects.toThrow('已有同名分支')
  await expect(add(join(base, 'nope'), 'nope', false)).rejects.toThrow('找不到本地分支 nope')
  await expect(add(join(base, 'bad'), '-bad')).rejects.toThrow('无效的分支或远程名称')
  // An empty folder is fine.
  mkdirSync(join(base, 'empty'))
  await add(join(base, 'empty'), 'empty-ok')
  expect(cli(join(base, 'empty'), 'branch', '--show-current')).toBe('empty-ok')
})

test('removing a worktree: never the main or current one, not a locked one, uncommitted work needs force', async () => {
  const path = join(base, 'repo-topic')
  await run({ op: 'worktreeAdd', path, branch: 'topic', create: true })
  await expect(run({ op: 'worktreeRemove', path: repo })).rejects.toThrow('不能删除主工作树')
  await expect(run({ op: 'worktreeRemove', path }, path)).rejects.toThrow('不能删除正在使用的工作树')
  await expect(run({ op: 'worktreeRemove', path: join(base, 'unknown') })).rejects.toThrow('找不到该工作树')
  writeFileSync(join(path, 'draft.txt'), 'unsaved')
  await expect(run({ op: 'worktreeRemove', path })).rejects.toThrow()
  expect(existsSync(join(path, 'draft.txt'))).toBe(true)
  cli(repo, 'worktree', 'lock', '--reason', 'keep', path)
  await expect(run({ op: 'worktreeRemove', path, force: true })).rejects.toThrow('工作树已锁定：keep')
  cli(repo, 'worktree', 'unlock', path)
  await run({ op: 'worktreeRemove', path, force: true })
  expect(existsSync(path)).toBe(false)
  // The branch stays.
  expect(cli(repo, 'branch', '--list', 'topic')).toContain('topic')
})

test('a worktree whose folder was deleted shows as prunable until pruned', async () => {
  const path = join(base, 'repo-gone')
  await run({ op: 'worktreeAdd', path, branch: 'gone', create: true })
  rmSync(path, { recursive: true, force: true })
  expect((await run({ op: 'status' })).worktrees.find((w) => w.path === path)?.prunable).toBeTruthy()
  await run({ op: 'worktreePrune' })
  expect((await run({ op: 'status' })).worktrees.map((w) => w.path)).toEqual([repo])
})

test('a linked worktree refreshes on shared refs and on its own files in the common Git directory', async () => {
  const { relevantShared } = await import('../src/main/watch')
  expect(relevantShared('refs/heads/main', 'worktrees/topic')).toBe(true)
  expect(relevantShared('packed-refs', 'worktrees/topic')).toBe(true)
  expect(relevantShared('worktrees\\topic\\HEAD', 'worktrees/topic')).toBe(true)
  expect(relevantShared('worktrees/topic/index', 'worktrees/topic')).toBe(true)
  expect(relevantShared('worktrees/other/index', 'worktrees/topic')).toBe(false)
  expect(relevantShared('worktrees/topic/index.lock', 'worktrees/topic')).toBe(false)
  // The main tree's HEAD and index belong to the main tree only.
  expect(relevantShared('HEAD', 'worktrees/topic')).toBe(false)
  expect(relevantShared('index', 'worktrees/topic')).toBe(false)
  expect(relevantShared('objects/ab/cd', 'worktrees/topic')).toBe(false)
})
