// Shared setup of tests/undo/: importing it registers the hooks for the importing test file.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { Git } from '../../src/main/git'
import { limits, record } from '../../src/main/git/undo'
import type { Command, Result } from '../../src/shared/ipc'

// The operation log: every write that moves a local ref is recorded under refs/nova/undo/, and can be undone and redone.
vi.setConfig({ testTimeout: 60_000 })
export let base: string, repo: string, hub: string, git: Git
export const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
export const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
export const head = () => cli(repo, 'rev-parse', 'HEAD')
export const refs = (cwd = repo) => cli(cwd, 'for-each-ref', '--format=%(refname)', 'refs/nova').split('\n').filter(Boolean)
export function commit(name: string, text: string) {
  writeFileSync(join(repo, name), text)
  cli(repo, 'add', '--', name)
  cli(repo, 'commit', '-qm', `${name} ${text}`)
}
export async function commitVia(name: string, text: string, message = `${name} ${text}`) {
  writeFileSync(join(repo, name), text)
  cli(repo, 'add', '--', name)
  await run({ op: 'commit', message })
}
export const log = () => run({ op: 'undoLog' })

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-undo-'))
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
  commit('a.txt', 'one')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
})
afterEach(() => {
  limits.keep = 50
  limits.days = 30
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

// A context for calling record directly, built the way Git.execute builds one.
export function ctxOf() {
  const g = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] })
  const call = async (args: string[], opts: { input?: string; allowOne?: boolean } = {}) => {
    try {
      return g(args, opts.input)
    } catch (e) {
      if (opts.allowOne && (e as { status?: number }).status === 1) return ''
      throw new Error(String((e as { stderr?: string }).stderr ?? e), { cause: e })
    }
  }
  return { git: call, operation: async () => '', write: async (a: string[]) => (await call(a)).trim() } as unknown as Parameters<typeof record>[0]
}
