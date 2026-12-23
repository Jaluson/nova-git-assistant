import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git } from '../src/main/git'
import { explain } from '../src/main/git/errors'
import type { Command, Result } from '../src/shared/ipc'

let base: string, repo: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
async function commit(name: string, text: string, cwd = repo) {
  writeFileSync(join(cwd, name), text)
  await run({ op: 'stage', files: [name] }, cwd)
  await run({ op: 'commit', message: name + ' ' + text }, cwd)
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'nova-multi-'))
  repo = join(base, 'repo')
  mkdirSync(repo)
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  await git.init(repo)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('a summary counts changes, conflicts and tracking in one read; an untracked folder counts once', async () => {
  expect(await run({ op: 'summary' })).toMatchObject({ branch: 'main', changes: 0, ahead: 0, behind: 0 })
  await commit('a.txt', 'one')
  const remote = join(base, 'remote.git')
  cli(base, 'init', '--bare', remote)
  await run({ op: 'addRemote', name: 'origin', url: remote })
  await run({ op: 'push', remote: 'origin' })
  await commit('a.txt', 'two')
  mkdirSync(join(repo, 'new'))
  writeFileSync(join(repo, 'new', 'x'), '1')
  writeFileSync(join(repo, 'new', 'y'), '2')
  writeFileSync(join(repo, 'a.txt'), 'dirty')
  const s = await run({ op: 'summary' })
  expect(s).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 1, behind: 0, changes: 2, conflicts: 0 })
  expect(s).toMatchObject({ tracked: 1, remote: 'origin' })
  expect(s.head).toMatch(/^[0-9a-f]{40}$/)
})

test('a summary says which remote to use and when the repository last fetched', async () => {
  let s = await run({ op: 'summary' })
  expect(s.remote).toBe('')
  expect(s.fetched).toBeUndefined()
  await commit('a.txt', 'one')
  const remote = join(base, 'remote.git')
  cli(base, 'init', '--bare', remote)
  // Without an upstream, "origin" wins over a remote listed before it.
  await run({ op: 'addRemote', name: 'backup', url: remote })
  await run({ op: 'addRemote', name: 'origin', url: remote })
  expect((await run({ op: 'summary' })).remote).toBe('origin')
  // With an upstream, its own remote wins, even when another remote's name is a prefix of it.
  await run({ op: 'addRemote', name: 'team/a', url: remote })
  cli(repo, 'push', '-u', 'team/a', 'main')
  const before = Date.now() - 2000
  await run({ op: 'fetch', remote: 'team/a' })
  s = await run({ op: 'summary' })
  expect(s.remote).toBe('team/a')
  expect(s.fetched).toBeGreaterThan(before)
  // The status bar reads it from the status, which also sees a fetch made outside the app.
  utimesSync(join(repo, '.git', 'FETCH_HEAD'), 1_700_000_000, 1_700_000_000)
  expect((await run({ op: 'status' })).fetched).toBe(1_700_000_000_000)
  // Git empties FETCH_HEAD before it finds out that the remote cannot be reached.
  rmSync(remote, { recursive: true, force: true })
  await expect(run({ op: 'fetch', remote: 'team/a' })).rejects.toThrow()
  expect((await run({ op: 'status' })).fetched).toBe(1_700_000_000_000)
})

test('trusting a folder adds it to safe.directory once, with forward slashes', async () => {
  await git.trust('C:\\work\\repo')
  await git.trust('C:\\work\\repo')
  const config = readFileSync(join(base, 'config'), 'utf8')
  expect(config.match(/directory = C:\/work\/repo/g)).toHaveLength(1)
})

test('explains Git refusing a folder owned by another account', () => {
  const output = "fatal: detected dubious ownership in repository at 'D:/x'\nTo add an exception, call:\n\tgit config --global --add safe.directory D:/x"
  expect(explain(output)).toMatch(/^这个目录属于另一个系统账户/)
  expect(explain(output)).toContain(output)
})
