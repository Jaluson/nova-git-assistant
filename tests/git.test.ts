import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git, redact } from '../src/main/git'
import type { Command, Result } from '../src/shared/ipc'

let base: string, repo: string, git: Git, controller: AbortController
const progress = vi.fn()
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
const status = (cwd = repo) => run({ op: 'status' }, cwd)
async function commit(text: string, cwd = repo) {
  writeFileSync(join(cwd, 'file'), text)
  await run({ op: 'stage', files: ['file'] }, cwd)
  await run({ op: 'commit', message: text }, cwd)
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'nova-git-'))
  repo = join(base, 'work space')
  mkdirSync(repo)
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(
    join(base, 'config'),
    '[init]\n defaultBranch = main\n[user]\n name = Tester\n email = tester@example.invalid\n',
  )
  controller = new AbortController()
  progress.mockClear()
  git = new Git('git', controller.signal, progress)
  await git.init(repo)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('unborn index, literal paths, both diff sides, discard, history and rename', async () => {
  expect(await git.version()).toMatch(/^git version/)
  const sub = join(repo, 'sub')
  mkdirSync(sub)
  expect(await git.root(sub)).toBe(repo)
  const history = { op: 'history', skip: 0, query: '' } as const
  expect(await run(history)).toEqual([])
  const path = '-中文 [a]  x',
    files = [path]
  writeFileSync(join(repo, path), 'first\n')
  writeFileSync(join(repo, '-中文 a  x'), 'other')
  expect((await status()).changes).toContainEqual({ path, x: '?', y: '?', conflict: false })
  expect(await run({ op: 'diff', side: 'work', path })).toContain('+first')
  await run({ op: 'stage', files })
  expect(cli(repo, 'diff', '--cached', '--name-only', '-z')).toBe(path + '\0')
  await run({ op: 'unstage', files })
  expect(cli(repo, 'ls-files')).toBe('')
  await run({ op: 'stage', files })
  writeFileSync(join(repo, path), 'second\n')
  expect((await status()).changes).toContainEqual({ path, x: 'A', y: 'M', conflict: false })
  expect(await run({ op: 'diff', side: 'index', path })).toContain('+first')
  expect(await run({ op: 'diff', side: 'work', path })).toContain('+second')
  await run({ op: 'discard', files })
  expect(readFileSync(join(repo, path), 'utf8')).toBe('first\n')
  const message = 'First [x]\n\nbody'
  await run({ op: 'commit', message })
  const [entry] = await run({ ...history, query: '[X]' })
  expect(entry).toMatchObject({ subject: 'First [x]', parents: [], author: 'Tester' })
  expect(await run({ ...history, skip: 1 })).toEqual([])
  expect(await run({ op: 'detail', hash: entry.hash })).toEqual({ message, files })
  expect(await run({ op: 'diff', side: 'commit', hash: entry.hash, path })).toContain('+first')
  cli(repo, 'mv', '--', path, 'new')
  expect((await status()).changes).toContainEqual({
    path: 'new',
    oldPath: path,
    x: 'R',
    y: '.',
    conflict: false,
  })
  await run({ op: 'unstage', files: ['new'] })
  expect(cli(repo, 'diff', '--cached')).toBe('')
}, 30000)

test('pages history by 50 and redacts each field without losing record boundaries', async () => {
  const input = Array.from({ length: 51 }, (_, i) => {
    const subject = `commit ${i} token=hidden`
    return `commit refs/heads/main\ncommitter Tester <tester@example.invalid> 1700000000 +0000\ndata ${subject.length}\n${subject}\n\n`
  }).join('')
  execFileSync('git', ['fast-import', '--quiet'], { cwd: repo, input })
  const first = await run({ op: 'history', skip: 0, query: '' })
  const next = await run({ op: 'history', skip: 50, query: '' })
  expect(first).toHaveLength(50)
  expect(next).toHaveLength(1)
  expect(next[0].subject).toBe('commit 0 token=***')
  expect(first[49].parents).toEqual([next[0].hash])
})

test('branch operations, conflict protection, resolution and detached HEAD', async () => {
  await commit('base')
  await run({ op: 'create', name: 'topic' })
  await commit('topic')
  await run({ op: 'rename', name: 'topic', next: 'feature' })
  await run({ op: 'switch', name: 'main' })
  await commit('main')
  await expect(run({ op: 'delete', name: 'feature' })).rejects.toThrow()
  await expect(run({ op: 'merge', name: 'feature' })).rejects.toThrow()
  expect((await status()).changes[0]).toMatchObject({ conflict: true, x: 'U', y: 'U' })
  await expect(run({ op: 'discard', files: ['file'] })).rejects.toThrow(/冲突/)
  await expect(run({ op: 'commit', message: 'bad' })).rejects.toThrow(/冲突/)
  await commit('resolved')
  await run({ op: 'delete', name: 'feature' })
  const [merge] = await run({ op: 'history', skip: 0, query: '' })
  expect(merge.parents).toHaveLength(2)
  expect((await run({ op: 'detail', hash: merge.hash })).files).toEqual(['file'])
  cli(repo, 'switch', '-q', '--detach')
  expect(await status()).toMatchObject({ detached: true, branch: merge.hash.slice(0, 7) })
}, 30000)

test('local bare remote, first push, clone, tracking, fetch, pull and rejected divergence', async () => {
  const url = join(base, 'remote.git'),
    copy = join(base, 'clone')
  mkdirSync(copy)
  cli(base, 'init', '--bare', url)
  await commit('one')
  const remote = 'origin'
  await run({ op: 'addRemote', name: remote, url: join(base, 'missing') })
  await run({ op: 'editRemote', name: remote, url })
  await run({ op: 'push', remote })
  expect((await status()).upstream).toBe('origin/main')
  await git.clone(url, copy)
  expect(progress).toHaveBeenCalled()
  await expect(git.clone(url, copy)).rejects.toThrow(/空目录/)
  await run({ op: 'create', name: 'dev' })
  await commit('two')
  await run({ op: 'push', remote })
  await run({ op: 'fetch', remote }, copy)
  expect((await status(copy)).branches).toContainEqual({ name: 'origin/dev', remote: true, upstream: '' })
  await run({ op: 'merge', name: 'origin/dev' }, copy)
  expect(readFileSync(join(copy, 'file'), 'utf8')).toBe('two')
  await run({ op: 'track', name: 'origin/dev' }, copy)
  expect((await status(copy)).upstream).toBe('origin/dev')
  await commit('three')
  expect((await status()).ahead).toBe(1)
  await run({ op: 'push', remote })
  await run({ op: 'fetch', remote }, copy)
  expect((await status(copy)).behind).toBe(1)
  await run({ op: 'pull', remote }, copy)
  expect(readFileSync(join(copy, 'file'), 'utf8')).toBe('three')
  await commit('four')
  await run({ op: 'push', remote })
  await commit('local', copy)
  await expect(run({ op: 'push', remote }, copy)).rejects.toThrow()
  await expect(run({ op: 'pull', remote }, copy)).rejects.toThrow()
  expect(readFileSync(join(copy, 'file'), 'utf8')).toBe('local')
  await run({ op: 'removeRemote', name: remote }, copy)
  expect((await status(copy)).remotes).toEqual([])
}, 45000)

test('switch and merge leave ignored local files intact', async () => {
  await commit('base')
  cli(repo, 'switch', '-qc', 'topic')
  writeFileSync(join(repo, 'private.txt'), 'tracked')
  cli(repo, 'add', 'private.txt')
  cli(repo, 'commit', '-qm', 'track')
  cli(repo, 'switch', '-q', 'main')
  writeFileSync(join(repo, '.git', 'info', 'exclude'), 'private.txt\n')
  writeFileSync(join(repo, 'private.txt'), 'local')
  for (const op of ['switch', 'merge'] as const) {
    await expect(run({ op, name: 'topic' })).rejects.toThrow()
    expect(readFileSync(join(repo, 'private.txt'), 'utf8')).toBe('local')
    expect(cli(repo, 'branch', '--show-current')).toBe('main')
  }
}, 15000)

test('rejects unsafe options, paths and helpers, protects untracked files and cancels', async () => {
  await expect(run({ op: 'switch', name: '--discard-changes' })).rejects.toThrow()
  await expect(run({ op: 'diff', path: '../config', side: 'work' })).rejects.toThrow()
  await expect(run({ op: 'addRemote', name: 'origin', url: 'ext::tool' })).rejects.toThrow()
  expect(redact('https://user:pass@host/path?token=hidden')).toBe('https://***@host/path?token=***')
  writeFileSync(join(repo, 'file'), 'keep')
  await expect(run({ op: 'discard', files: ['file'] })).rejects.toThrow()
  expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('keep')
  const pending = status()
  controller.abort()
  await expect(pending).rejects.toThrow(/取消/)
  await expect(status()).rejects.toThrow()
})
