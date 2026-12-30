// Shared setup of tests/rewrite/: importing it registers the hooks for the importing test file.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { Git } from '../../src/main/git'
import type { Command, Result, RewriteAction } from '../../src/shared/ipc'

// Rewrites of unpushed commits: in the object store (memory) and through a real rebase (taken when a replay
// conflicts), and splitting a commit. Everything runs in repositories under the system temp directory.
export let base: string, repo: string, hub: string, git: Git, root: string
export const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
export const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>

/** Commits `files` (null deletes) with `message`; returns the new hash. */
export function commit(files: Record<string, string | null>, message: string, cwd = repo) {
  for (const [name, text] of Object.entries(files)) {
    if (text === null) cli(cwd, 'rm', '-q', '--', name)
    else {
      writeFileSync(join(cwd, name), text)
      cli(cwd, 'add', '--', name)
    }
  }
  cli(cwd, 'commit', '-qm', message)
  return cli(cwd, 'rev-parse', 'HEAD')
}
export const subjects = (range = `${root}..HEAD`) => cli(repo, 'log', '--reverse', '--format=%s', range).split('\n').filter(Boolean)
export const head = () => cli(repo, 'rev-parse', 'HEAD')
export type S = [string, RewriteAction, string?]
export const planOf = (steps: S[], over: { base?: string; head?: string } = {}) => ({
  base: over.base ?? root,
  head: over.head ?? head(),
  steps: steps.map(([hash, action, message]) => ({ hash, action, ...(message ? { message } : {}) })),
})
export const picks = (hashes: string[]): S[] => hashes.map((h) => [h, 'pick'])
export const inProgress = () => existsSync(join(repo, '.git', 'rebase-merge'))

vi.setConfig({ testTimeout: 60000 })
export let c: string[]
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-rewrite-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(
    join(base, 'config'),
    '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n[core]\n autocrlf = false\n',
  )
  git = new Git('git', new AbortController().signal, () => {})
  hub = join(base, 'hub.git')
  repo = join(base, 'repo')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  root = commit({ 'a.txt': 'root\n' }, 'root')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
  // Five unpushed commits, each in a file of its own: any reorder replays without a conflict.
  c = [1, 2, 3, 4, 5].map((n) => commit({ [`f${n}.txt`]: `${n}\n` }, `c${n}`))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

/** A branch whose commits touch x.txt in turn: swapping the first two conflicts in the object store. */
export function conflictingRepo() {
  const x1 = commit({ 'x.txt': '1\n', 'y1.txt': 'y\n' }, 'x1')
  const x2 = commit({ 'x.txt': '1\n2\n' }, 'x2')
  const p = commit({ 'p.txt': 'p\n' }, 'p')
  const q = commit({ 'q.txt': 'q\n' }, 'q')
  const r = commit({ 'r.txt': 'r\n' }, 'r')
  return { x1, x2, p, q, r, base: c[4]! }
}

/** Resolves every conflict the rebase stops at by taking the final x.txt, then continues until it ends. */
export async function finishRebase() {
  for (let i = 0; i < 6 && inProgress(); i++) {
    writeFileSync(join(repo, 'x.txt'), '1\n2\n')
    cli(repo, 'add', 'x.txt')
    await run({ op: 'continue' }).catch(() => {})
  }
  expect(inProgress()).toBe(false)
}
