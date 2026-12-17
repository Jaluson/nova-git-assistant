import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git, invalidateRefs } from '../src/main/git'
import { refsChange, relevant } from '../src/main/watch'
import type { Command, Result } from '../src/shared/ipc'

let base: string, repo: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-large-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  repo = join(base, 'repo')
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'one')
  cli(repo, 'add', '.')
  cli(repo, 'commit', '-qm', 'one')
  invalidateRefs()
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('a cached status reuses branch and tag reads until the cache is cleared; a plain one reads them again', async () => {
  expect((await run({ op: 'status', cached: true })).branches.map((b) => b.name)).toEqual(['main'])
  // A branch made behind the app's back shows after the cache is cleared or on a fresh read.
  cli(repo, 'branch', 'side')
  writeFileSync(join(repo, 'a.txt'), 'two')
  const cached = await run({ op: 'status', cached: true })
  expect(cached.branches.map((b) => b.name)).toEqual(['main'])
  // Working tree changes are never cached.
  expect(cached.changes.map((c) => c.path)).toEqual(['a.txt'])
  expect((await run({ op: 'status' })).branches.map((b) => b.name)).toEqual(['main', 'side'])
  cli(repo, 'tag', 'v1')
  expect((await run({ op: 'status', cached: true })).tags).toEqual([])
  invalidateRefs()
  expect((await run({ op: 'status', cached: true })).tags.map((t) => t.name)).toEqual(['v1'])
})

test('Git speedups are switched on and off in the repository config and show in the status', async () => {
  expect((await run({ op: 'status' })).speedup).toEqual({ untrackedCache: false, fsmonitor: false })
  await run({ op: 'speedup', enable: true })
  expect(cli(repo, 'config', '--local', 'core.untrackedCache')).toBe('true')
  invalidateRefs()
  expect((await run({ op: 'status' })).speedup.untrackedCache).toBe(true)
  // Set by hand (or by Git for Windows' own setup) it reads as on too.
  cli(repo, 'config', 'core.fsmonitor', 'true')
  invalidateRefs()
  expect((await run({ op: 'status' })).speedup).toEqual({ untrackedCache: true, fsmonitor: true })
  await run({ op: 'speedup', enable: false })
  expect(() => cli(repo, 'config', '--local', 'core.untrackedCache')).toThrow()
  expect(() => cli(repo, 'config', '--local', 'core.fsmonitor')).toThrow()
  // Turning off twice is harmless.
  await run({ op: 'speedup', enable: false })
})

test('folders Git ignores as a whole are listed for the watcher to skip', async () => {
  writeFileSync(join(repo, '.gitignore'), 'dist/\n*.log\ncache/\n')
  mkdirSync(join(repo, 'dist', 'assets'), { recursive: true })
  writeFileSync(join(repo, 'dist', 'assets', 'app.js'), 'x')
  mkdirSync(join(repo, 'src'))
  writeFileSync(join(repo, 'src', 'debug.log'), 'x')
  writeFileSync(join(repo, 'src', 'main.ts'), 'x')
  mkdirSync(join(repo, 'src', 'cache'))
  writeFileSync(join(repo, 'src', 'cache', 'a.bin'), 'x')
  expect((await git.ignoredFolders(repo)).sort()).toEqual(['dist/', 'src/cache/'])
  const ignored = ['dist/', 'src/cache/']
  expect(relevant('dist/assets/app.js', ignored)).toBe(false)
  expect(relevant('dist\\assets\\app.js', ignored)).toBe(false)
  expect(relevant('dist', ignored)).toBe(false)
  expect(relevant('distribution/a.ts', ignored)).toBe(true)
  expect(relevant('src/main.ts', ignored)).toBe(true)
  expect(relevant('.git/refs/heads/main', ignored)).toBe(true)
})

test('only changes under .git other than the index clear the cached branch lists', () => {
  expect(refsChange('.git/refs/heads/main')).toBe(true)
  expect(refsChange('.git\\HEAD')).toBe(true)
  expect(refsChange('.git/packed-refs')).toBe(true)
  expect(refsChange('.git/worktrees/topic/HEAD')).toBe(true)
  expect(refsChange('.git/index')).toBe(false)
  expect(refsChange('.git/objects/ab/cd')).toBe(false)
  expect(refsChange('src/a.ts')).toBe(false)
})
