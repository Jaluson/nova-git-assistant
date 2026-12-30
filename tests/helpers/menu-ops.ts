// Shared setup of tests/menu-ops/: importing it registers the hooks for the importing test file.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { Git } from '../../src/main/git'
import { type Command, type Result } from '../../src/shared/ipc'

// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })

// The operations behind the context menus of branches, commits, remotes and worktrees: checkout, rebase, reset,
// upstream, remote rename, merge-commit revert and worktree lock, unlock, move and repair.
export let base: string, repo: string, hub: string, git: Git
export const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
export const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
export function commit(cwd: string, name: string, text: string) {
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
