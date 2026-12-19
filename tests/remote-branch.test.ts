import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git, trackingBranch } from '../src/main/git'
import { within } from '../src/main/platform'
import { ErrorBoundary } from '../src/renderer/src/ErrorBoundary'
import { remoteTarget } from '../src/renderer/src/branchTarget'
import type { Command, Result } from '../src/shared/ipc'

vi.mock('electron', () => ({ dialog: {}, shell: {} }))

let base: string, repo: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C) => git.execute(repo, c) as Promise<Result<C>>

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-remote-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  const hub = join(base, 'hub.git')
  const seed = join(base, 'seed')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(seed)
  cli(seed, 'init', '-q')
  writeFileSync(join(seed, 'a.txt'), 'one')
  cli(seed, 'add', '.')
  cli(seed, 'commit', '-qm', 'one')
  cli(seed, 'remote', 'add', 'origin', hub)
  cli(seed, 'push', '-q', 'origin', 'main', 'main:feature/x', 'main:other')
  cli(base, 'clone', '-q', hub, 'repo')
  repo = join(base, 'repo')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('a remote branch maps to the local branch that tracks it, or to none', () => {
  const branches = [
    { name: 'main', remote: false, upstream: 'origin/main' },
    { name: 'mine', remote: false, upstream: 'team/a/topic' },
    { name: 'other', remote: false, upstream: '' },
    { name: 'origin/main', remote: true, upstream: '' },
  ]
  expect(trackingBranch(branches, 'origin/main', ['origin'])).toBe('main')
  expect(trackingBranch(branches, 'team/a/topic', ['team', 'team/a'])).toBe('mine')
  expect(trackingBranch(branches, 'origin/feature/x', ['origin'])).toBeUndefined()
  // Same short name, but not tracking it: Git would refuse to create the branch.
  expect(trackingBranch(branches, 'origin/other', ['origin'])).toBe(false)
})

test('checking out a remote branch that a local branch tracks switches to it instead of failing', async () => {
  await run({ op: 'track', name: 'origin/feature/x' })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature/x')
  // origin/main already has the local main; this used to fail with "a branch named 'main' already exists".
  await run({ op: 'track', name: 'origin/main' })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  // Again while already on it is harmless.
  await run({ op: 'track', name: 'origin/main' })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  // With changes and "stash first", the stash is named after the local branch.
  writeFileSync(join(repo, 'a.txt'), 'dirty')
  await run({ op: 'track', name: 'origin/feature/x', stash: true })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature/x')
  expect(cli(repo, 'stash', 'list')).toContain('切换到 feature/x 前自动储藏（来自 main）')
})

test('a same-named local branch that tracks something else is a clear error, not a Git one', async () => {
  cli(repo, 'branch', '--no-track', 'other', 'main')
  await expect(run({ op: 'track', name: 'origin/other' })).rejects.toThrow('本地已有同名分支，但它没有跟踪 origin/other')
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  // Given another name, it is checked out under that name and tracks the remote branch.
  await expect(run({ op: 'track', name: 'origin/other', as: '-x' })).rejects.toThrow('无效的分支或远程名称')
  await run({ op: 'track', name: 'origin/other', as: 'origin-other' })
  expect(cli(repo, 'branch', '--show-current')).toBe('origin-other')
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'origin-other@{upstream}')).toBe('origin/other')
})

test('the commonest refusals get a Chinese explanation', async () => {
  const { explain } = await import('../src/main/git/errors')
  expect(explain("remote: error: By default, deleting the current branch is denied")).toContain('远程不允许删除它的默认分支')
  expect(explain("fatal: 'main' is already used by worktree at '/x'")).toContain('已经在另一个工作树中检出')
  expect(explain("fatal: a branch named 'x' already exists")).toContain('同名对象已存在')
})

test('within tells whether a folder holds another', () => {
  expect(within(join(base, 'repo'), join(base, 'repo'))).toBe(true)
  expect(within(join(base, 'repo'), join(base, 'repo', 'out', 'main'))).toBe(true)
  expect(within(join(base, 'repo'), join(base, 'repo2'))).toBe(false)
  expect(within(join(base, 'repo', 'sub'), join(base, 'repo'))).toBe(false)
})

test('the error boundary shows the error and a way back instead of a blank window', () => {
  const error = new Error('boom')
  expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ error })
  const boundary = new ErrorBoundary({ children: createElement('p', null, 'app') })
  expect(renderToStaticMarkup(boundary.render() as never)).toBe('<p>app</p>')
  boundary.state = { error, copied: false }
  const html = renderToStaticMarkup(boundary.render() as never)
  expect(html).toContain('界面出错了')
  expect(html).toContain('boom')
  expect(html).toContain('重新加载界面')
  expect(html).toContain('aria-label="关闭 · Close"')
})

test('pulling a branch the remote does not have says what to do instead of a raw Git error', async () => {
  cli(repo, 'switch', '-qc', 'lonely')
  await expect(run({ op: 'pull', remote: 'origin' })).rejects.toThrow('lonely 还没有上游分支，远程 origin 上也没有同名分支')
  // An upstream deleted on the remote after it was tracked.
  await run({ op: 'track', name: 'origin/other' })
  cli(repo, 'push', '-q', 'origin', '--delete', 'other')
  await expect(run({ op: 'pull', remote: 'origin' })).rejects.toThrow('远程 origin 上已经没有 other 分支')
})

test('cleaning merged branches leaves branches checked out in another worktree', async () => {
  cli(repo, 'branch', 'busy')
  cli(repo, 'branch', 'idle')
  cli(repo, 'worktree', 'add', '-q', join(base, 'wt'), 'busy')
  await run({ op: 'pruneMerged', names: ['busy', 'idle'] })
  expect(cli(repo, 'branch', '--list', 'busy')).toContain('busy')
  expect(cli(repo, 'branch', '--list', 'idle')).toBe('')
  await expect(run({ op: 'pruneMerged', names: ['busy'] })).rejects.toThrow('没有可清理')
})

test('a remote branch whose local branch is checked out in another worktree opens that worktree', async () => {
  cli(repo, 'branch', '--track', 'other', 'origin/other')
  const wt = join(base, 'wt-other')
  cli(repo, 'worktree', 'add', '-q', wt, 'other')
  const s = await run({ op: 'status' })
  const target = remoteTarget(s, 'origin/other')
  expect(target.local?.name).toBe('other')
  expect(target.here).toBe(false)
  expect(target.away?.branch).toBe('other')
  // main is current here, so its remote switches nowhere and opens nothing.
  expect(remoteTarget(s, 'origin/main')).toMatchObject({ here: true, away: undefined })
  // A remote nobody tracks is checked out fresh.
  expect(remoteTarget(s, 'origin/feature/x')).toMatchObject({ local: undefined, away: undefined })
})

test('a commit cannot be undone in the middle of a conflicting merge', async () => {
  cli(repo, 'switch', '-q', '-c', 'side')
  writeFileSync(join(repo, 'a.txt'), 'side')
  cli(repo, 'commit', '-qam', 'side')
  cli(repo, 'switch', '-q', 'main')
  writeFileSync(join(repo, 'a.txt'), 'main')
  cli(repo, 'commit', '-qam', 'main')
  expect(() => cli(repo, 'merge', '-q', 'side')).toThrow()
  // Resolved but not yet committed: the merge is still in progress.
  cli(repo, 'add', 'a.txt')
  const head = cli(repo, 'rev-parse', 'HEAD')
  await expect(run({ op: 'undoCommit', hash: head })).rejects.toThrow('请先完成或中止')
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(head)
})
