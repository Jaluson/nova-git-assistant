import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })
import { Git } from '../src/main/git'
import { command, type Command, type Result } from '../src/shared/ipc'

// The operations behind the context menus of branches, commits, remotes and worktrees: checkout, rebase, reset,
// upstream, remote rename, merge-commit revert and worktree lock, unlock, move and repair.
let base: string, repo: string, hub: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
function commit(cwd: string, name: string, text: string) {
  writeFileSync(join(cwd, name), text)
  cli(cwd, 'add', '--', name)
  cli(cwd, 'commit', '-qm', `${name} ${text}`)
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-menu-'))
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

test('the new commands parse, and refuse what has no value', () => {
  expect(command.safeParse({ op: 'resetTo', hash: 'a'.repeat(40), mode: 'soft' }).success).toBe(true)
  expect(command.safeParse({ op: 'resetTo', hash: 'a'.repeat(40), mode: 'hard' }).success).toBe(false)
  expect(command.safeParse({ op: 'checkout', hash: 'main' }).success).toBe(false)
  expect(command.safeParse({ op: 'revert', hash: 'a'.repeat(40), mainline: 0 }).success).toBe(false)
  expect(command.safeParse({ op: 'worktreeLock', path: 'C:/x', reason: 'a\0b' }).success).toBe(true)
})

test('checkout detaches HEAD at a commit and refuses an unknown one', async () => {
  const first = cli(repo, 'rev-parse', 'HEAD')
  commit(repo, 'b.txt', 'two')
  await run({ op: 'checkout', hash: first })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(first)
  expect(cli(repo, 'branch', '--show-current')).toBe('')
  await expect(run({ op: 'checkout', hash: 'f'.repeat(40) })).rejects.toThrow()
  // A tree is not a commit.
  await expect(run({ op: 'checkout', hash: cli(repo, 'rev-parse', 'HEAD^{tree}') })).rejects.toThrow('找不到该提交')
})

test('rebase replays the current branch onto a branch or a commit, and refuses a dirty tree or itself', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'topic.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'main.txt', 'main')
  cli(repo, 'switch', '-q', 'topic')
  await expect(run({ op: 'rebase', onto: 'topic' })).rejects.toThrow('不能变基到自己')
  writeFileSync(join(repo, 'a.txt'), 'dirty')
  await expect(run({ op: 'rebase', onto: 'main' })).rejects.toThrow('变基前请先提交或储藏')
  cli(repo, 'checkout', '--', 'a.txt')
  await run({ op: 'rebase', onto: 'main' })
  expect(cli(repo, 'log', '--format=%s', '-3').split('\n')).toEqual(['topic.txt topic', 'main.txt main', 'a.txt one'])
  // Onto a full commit hash.
  const base1 = cli(repo, 'rev-parse', 'HEAD~2')
  await run({ op: 'rebase', onto: base1 })
  expect(cli(repo, 'rev-parse', 'HEAD~2')).toBe(base1)
})

test('rebase refuses commits a remote already has', async () => {
  commit(repo, 'm.txt', 'main')
  cli(repo, 'push', '-q')
  cli(repo, 'switch', '-qc', 'other', 'HEAD~1')
  commit(repo, 'o.txt', 'other')
  cli(repo, 'switch', '-q', 'main')
  await expect(run({ op: 'rebase', onto: 'other' })).rejects.toThrow('已推送到远程')
})

test('a rebase that conflicts stays in progress and can be aborted', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'a.txt', 'topic version')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'a.txt', 'main version')
  cli(repo, 'switch', '-q', 'topic')
  await expect(run({ op: 'rebase', onto: 'main' })).rejects.toThrow()
  expect((await run({ op: 'status' })).operation).toBe('rebase')
  await run({ op: 'abort' })
  expect((await run({ op: 'status' })).operation).toBe('')
})

test('resetTo keeps the changes of the commits it leaves behind, and only unpushed ones', async () => {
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
  // Not to the commit it is already at, not forward, and never past a commit a remote has.
  await expect(run({ op: 'resetTo', hash: pushed, mode: 'soft' })).rejects.toThrow('已经在这个提交')
  cli(repo, 'add', '.')
  cli(repo, 'commit', '-qm', 'more')
  const tip = cli(repo, 'rev-parse', 'HEAD')
  cli(repo, 'push', '-q')
  commit(repo, 'd.txt', 'four')
  await expect(run({ op: 'resetTo', hash: pushed, mode: 'soft' })).rejects.toThrow('已推送到远程')
  await run({ op: 'resetTo', hash: tip, mode: 'soft' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(tip)
  cli(repo, 'switch', '-qc', 'other', pushed)
  await expect(run({ op: 'resetTo', hash: tip, mode: 'soft' })).rejects.toThrow('更早的提交')
})

test('resetTo refuses to go back across a merge commit', async () => {
  const start = cli(repo, 'rev-parse', 'HEAD')
  cli(repo, 'switch', '-qc', 'side')
  commit(repo, 's.txt', 'side')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'm.txt', 'main')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  await expect(run({ op: 'resetTo', hash: start, mode: 'soft' })).rejects.toThrow('合并提交')
})

test('setUpstream and unsetUpstream change what a local branch tracks', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 't.txt', 'topic')
  cli(repo, 'push', '-q', 'origin', 'topic')
  await expect(run({ op: 'setUpstream', name: 'topic', upstream: 'origin/missing' })).rejects.toThrow('远程分支不存在')
  await expect(run({ op: 'setUpstream', name: 'nope', upstream: 'origin/topic' })).rejects.toThrow('本地分支不存在')
  await run({ op: 'setUpstream', name: 'topic', upstream: 'origin/topic' })
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/topic')
  await run({ op: 'setUpstream', name: 'topic', upstream: 'origin/main' })
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/main')
  await run({ op: 'unsetUpstream', name: 'topic' })
  expect(() => cli(repo, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toThrow()
  await expect(run({ op: 'unsetUpstream', name: 'topic' })).rejects.toThrow('没有上游')
})

test('a remote can be renamed, but not onto a name that is taken or invalid', async () => {
  cli(repo, 'remote', 'add', 'extra', hub)
  await expect(run({ op: 'renameRemote', name: 'origin', next: 'extra' })).rejects.toThrow()
  await expect(run({ op: 'renameRemote', name: 'origin', next: '-bad' })).rejects.toThrow('无效的分支或远程名称')
  await run({ op: 'renameRemote', name: 'origin', next: 'upstream' })
  expect(cli(repo, 'remote').split('\n').sort()).toEqual(['extra', 'upstream'])
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'main@{upstream}')).toBe('upstream/main')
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
