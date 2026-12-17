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
  expect(html).toContain('aria-label="关闭"')
})
