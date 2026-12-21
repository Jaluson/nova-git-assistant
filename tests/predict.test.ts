import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git } from '../src/main/git'
import type { Command, Result } from '../src/shared/ipc'

// Conflict prediction must agree with what the real command then does, and must not touch refs or files.
vi.setConfig({ testTimeout: 60_000 })
let base: string, repo: string, git: Git
const cli = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
const run = <C extends Command>(c: C) => git.execute(repo, c) as Promise<Result<C>>
const predict = (what: Extract<Command, { op: 'predict' }>['what']) => run({ op: 'predict', what })
function commit(name: string, text: string) {
  writeFileSync(join(repo, name), text)
  cli('add', '--', name)
  cli('commit', '-qm', `${name} ${text}`)
  return cli('rev-parse', 'HEAD')
}
/** Everything a prediction must leave alone. */
const world = () => [cli('for-each-ref', '--format=%(refname) %(objectname)'), cli('status', '--porcelain'), cli('rev-parse', 'HEAD')].join('\n--\n')
/** Runs a real command and returns the files left in conflict (the command is aborted afterwards). */
function conflictsOf(...args: string[]): string[] {
  try {
    cli(...args)
    return []
  } catch {
    const files = cli('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)
    for (const abort of [['merge', '--abort'], ['cherry-pick', '--abort'], ['revert', '--abort'], ['rebase', '--abort']])
      try {
        cli(...abort)
        break
      } catch {
        /* not that one */
      }
    return files
  }
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-predict-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  repo = join(base, 'repo')
  mkdirSync(repo)
  cli('init', '-q')
  commit('a.txt', 'one\n')
  commit('b.txt', 'b\n')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('cherry-pick: conflicting and clean agree with the real command', async () => {
  cli('switch', '-qc', 'topic', 'HEAD~1')
  const clash = commit('a.txt', 'topic\n')
  const fine = commit('c.txt', 'c\n')
  cli('switch', '-q', 'main')
  commit('a.txt', 'main\n')
  const before = world()
  expect(await predict({ kind: 'cherryPick', hash: clash })).toEqual({ available: true, clean: false, conflicts: [{ path: 'a.txt' }] })
  expect(await predict({ kind: 'cherryPick', hash: fine })).toEqual({ available: true, clean: true, conflicts: [] })
  expect(world()).toBe(before)
  expect(conflictsOf('cherry-pick', clash)).toEqual(['a.txt'])
  expect(conflictsOf('cherry-pick', fine)).toEqual([])
})

test('revert: conflicting and clean agree with the real command', async () => {
  const change = commit('a.txt', 'two\n')
  commit('a.txt', 'three\n')
  const unrelated = commit('d.txt', 'd\n')
  const before = world()
  expect(await predict({ kind: 'revert', hash: change })).toMatchObject({ clean: false, conflicts: [{ path: 'a.txt' }] })
  expect(await predict({ kind: 'revert', hash: unrelated })).toMatchObject({ clean: true, conflicts: [] })
  expect(world()).toBe(before)
  expect(conflictsOf('revert', '--no-edit', change)).toEqual(['a.txt'])
  expect(conflictsOf('revert', '--no-edit', unrelated)).toEqual([])
})

test('merge: conflicting and clean agree with the real command', async () => {
  cli('switch', '-qc', 'clash', 'HEAD~1')
  commit('a.txt', 'clash\n')
  cli('switch', '-qc', 'fine', 'HEAD~1')
  commit('e.txt', 'e\n')
  cli('switch', '-q', 'main')
  commit('a.txt', 'main\n')
  const before = world()
  expect(await predict({ kind: 'merge', name: 'clash' })).toEqual({ available: true, clean: false, conflicts: [{ path: 'a.txt' }] })
  expect(await predict({ kind: 'merge', name: 'fine' })).toEqual({ available: true, clean: true, conflicts: [] })
  expect(world()).toBe(before)
  expect(conflictsOf('merge', '--no-edit', 'clash')).toEqual(['a.txt'])
  expect(conflictsOf('merge', '--no-edit', 'fine')).toEqual([])
})

test('rebase: names the step that conflicts, and agrees with the real command', async () => {
  cli('switch', '-qc', 'feature')
  commit('f1.txt', 'one\n')
  commit('a.txt', 'feature\n')
  commit('f3.txt', 'three\n')
  cli('switch', '-qc', 'clean', 'main')
  commit('f1.txt', 'one\n')
  cli('switch', '-q', 'feature')
  cli('branch', 'onto-clash', 'main')
  cli('switch', '-q', 'onto-clash')
  commit('a.txt', 'upstream\n')
  cli('switch', '-q', 'feature')
  const before = world()
  const clash = await predict({ kind: 'rebase', onto: 'onto-clash' })
  expect(clash).toEqual({ available: true, clean: false, conflicts: [{ path: 'a.txt', step: 1 }] })
  expect(world()).toBe(before)
  expect(conflictsOf('rebase', 'onto-clash')).toEqual(['a.txt'])
  cli('switch', '-q', 'feature')
  cli('branch', 'quiet', 'main')
  cli('switch', '-q', 'quiet')
  commit('q.txt', 'q\n')
  cli('switch', '-q', 'feature')
  expect(await predict({ kind: 'rebase', onto: 'quiet' })).toEqual({ available: true, clean: true, conflicts: [] })
  expect(conflictsOf('rebase', 'quiet')).toEqual([])
})

test('rewrite: a reorder that conflicts is predicted, a harmless one is not', async () => {
  const base0 = cli('rev-parse', 'HEAD')
  const one = commit('a.txt', 'two\n')
  const two = commit('a.txt', 'three\n')
  const three = commit('z.txt', 'z\n')
  const plan = (order: string[]) => ({ base: base0, head: three, steps: order.map((hash) => ({ hash, action: 'pick' as const })) })
  const before = world()
  const same = await predict({ kind: 'rewrite', plan: plan([one, two, three]) })
  expect(same).toMatchObject({ available: true, clean: true })
  const swapped = await predict({ kind: 'rewrite', plan: plan([two, one, three]) })
  expect(swapped.clean).toBe(false)
  expect(swapped.conflicts.map((c) => c.path)).toContain('a.txt')
  const harmless = await predict({ kind: 'rewrite', plan: plan([one, three, two]) })
  expect(harmless.clean).toBe(true)
  expect(world()).toBe(before)
})

test('a repository without commits has nothing to predict', async () => {
  const empty = join(base, 'empty')
  mkdirSync(empty)
  execFileSync('git', ['init', '-q'], { cwd: empty })
  const result = await git.execute(empty, { op: 'predict', what: { kind: 'merge', name: 'x' } })
  expect(result).toEqual({ available: false, clean: true, conflicts: [] })
})
