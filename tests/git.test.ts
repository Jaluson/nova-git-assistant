import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })
import { Git, parseTrack, redact } from '../src/main/git'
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
  expect(await run({ op: 'detail', hash: entry.hash })).toEqual({
    message,
    files: [{ path, status: 'A', added: 1, removed: 0 }],
  })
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
  expect((await run({ op: 'detail', hash: merge.hash })).files.map((f) => f.path)).toEqual(['file'])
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
  expect((await status(copy)).branches).toContainEqual(expect.objectContaining({ name: 'origin/dev', remote: true, upstream: '', ahead: 0, behind: 0 }))
  await run({ op: 'merge', name: 'origin/dev' }, copy)
  expect(readFileSync(join(copy, 'file'), 'utf8')).toBe('two')
  await run({ op: 'track', name: 'origin/dev' }, copy)
  expect((await status(copy)).upstream).toBe('origin/dev')
  await commit('three')
  const ahead = await status()
  expect(ahead.ahead).toBe(1)
  expect(ahead.outgoing).toEqual([ahead.head])
  expect(ahead.branches.find((b) => b.name === 'dev')).toMatchObject({ ahead: 1, behind: 0 })
  await run({ op: 'push', remote })
  await run({ op: 'fetch', remote }, copy)
  const behind = await status(copy)
  expect(behind.behind).toBe(1)
  expect(behind.incoming).toHaveLength(1)
  expect(behind.outgoing).toEqual([])
  expect(behind.branches.find((b) => b.name === 'dev')).toMatchObject({ ahead: 0, behind: 1 })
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

test('tracking a remote branch switches to the local branch of the same name when it exists', async () => {
  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await commit('one')
  await run({ op: 'addRemote', name: 'origin', url })
  await run({ op: 'push', remote: 'origin' })
  await run({ op: 'create', name: 'dev' })
  await commit('two')
  cli(repo, 'push', '-q', '-u', 'origin', 'dev')
  await run({ op: 'switch', name: 'main' })
  // The local dev branch exists, so it is switched to instead of creating a second one.
  await run({ op: 'track', name: 'origin/dev' })
  expect((await status()).branch).toBe('dev')
  // Already on it: the same request is not an error.
  await run({ op: 'track', name: 'origin/dev' })
  expect((await status()).branch).toBe('dev')
  // A remote branch without a local copy still gets a tracking branch.
  cli(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/topic')
  await run({ op: 'track', name: 'origin/topic' })
  expect(await status()).toMatchObject({ branch: 'topic', upstream: 'origin/topic' })
}, 30000)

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

test('detail reports renames, binary files and line stats', async () => {
  writeFileSync(join(repo, 'a.txt'), 'one\ntwo\nthree\nfour\nfive\n')
  writeFileSync(join(repo, 'bin'), Buffer.from([0, 1, 2, 0, 3]))
  cli(repo, 'add', '.')
  cli(repo, 'commit', '-qm', 'base')
  cli(repo, 'mv', 'a.txt', 'b.txt')
  writeFileSync(join(repo, 'b.txt'), 'one\ntwo\nthree\nfour\nsix\n')
  writeFileSync(join(repo, 'bin'), Buffer.from([0, 9, 9, 0]))
  cli(repo, 'add', '-A')
  cli(repo, 'commit', '-qm', 'move')
  const head = cli(repo, 'rev-parse', 'HEAD')
  const { files } = await run({ op: 'detail', hash: head })
  expect(files).toContainEqual({ path: 'b.txt', oldPath: 'a.txt', status: 'R', added: 1, removed: 1 })
  expect(files).toContainEqual({ path: 'bin', status: 'M', added: -1, removed: -1 })
})

test('amend, undo unpushed commit and guards', async () => {
  await expect(run({ op: 'commit', message: 'x', amend: true })).rejects.toThrow(/可修改/)
  await commit('one')
  const first = (await status()).head!
  await expect(run({ op: 'undoCommit', hash: first })).rejects.toThrow(/首个/)
  await run({ op: 'commit', message: 'one, reworded', amend: true })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('one, reworded')
  expect(cli(repo, 'rev-list', '--count', 'HEAD')).toBe('1')
  await commit('two')
  const second = (await status()).head!
  await expect(run({ op: 'undoCommit', hash: first })).rejects.toThrow(/已变化/)
  await run({ op: 'undoCommit', hash: second })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('one, reworded')
  expect((await status()).changes).toContainEqual({ path: 'file', x: 'M', y: '.', conflict: false })
  await run({ op: 'commit', message: 'two again' })
  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  await run({ op: 'push', remote: 'origin' })
  await expect(run({ op: 'undoCommit', hash: (await status()).head! })).rejects.toThrow(/已推送/)
}, 30000)

test('stash push, apply, pop and drop with stale protection', async () => {
  await commit('base')
  await expect(run({ op: 'stashPush', untracked: false })).rejects.toThrow(/没有/)
  writeFileSync(join(repo, 'new.txt'), 'untracked')
  await expect(run({ op: 'stashPush', untracked: false })).rejects.toThrow(/没有/)
  writeFileSync(join(repo, 'file'), 'changed')
  await run({ op: 'stashPush', untracked: true, message: '  half done  ' })
  let s = await status()
  expect(s.changes).toEqual([])
  expect(s.stashes).toHaveLength(1)
  expect(s.stashes[0]).toMatchObject({ index: 0, message: expect.stringContaining('half done') })
  const [entry] = s.stashes
  await run({ op: 'stashApply', index: 0, hash: entry.hash })
  expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('changed')
  expect((await status()).stashes).toHaveLength(1)
  cli(repo, 'stash', '-u')
  s = await status()
  expect(s.stashes).toHaveLength(2)
  await expect(run({ op: 'stashDrop', index: 0, hash: entry.hash })).rejects.toThrow(/已变化/)
  await run({ op: 'stashDrop', index: 1, hash: entry.hash })
  await run({ op: 'stashPop', index: 0, hash: s.stashes[0].hash })
  s = await status()
  expect(s.stashes).toEqual([])
  expect(readFileSync(join(repo, 'new.txt'), 'utf8')).toBe('untracked')
}, 30000)

test('create, list, push and delete tags', async () => {
  await commit('one')
  const head = (await status()).head!
  await run({ op: 'tagCreate', name: 'v1', hash: head })
  await run({ op: 'tagCreate', name: 'v1.1', hash: head, message: 'release notes' })
  await expect(run({ op: 'tagCreate', name: 'v1', hash: head })).rejects.toThrow(/已存在/)
  await expect(run({ op: 'tagCreate', name: '-f', hash: head })).rejects.toThrow()
  const tags = (await status()).tags
  // A lightweight tag names the commit itself and has no message; an annotated one names its tag object, with its subject.
  expect(tags).toContainEqual({ name: 'v1', hash: head, object: head })
  expect(tags).toContainEqual({ name: 'v1.1', hash: head, object: cli(repo, 'rev-parse', 'v1.1'), message: 'release notes' })
  expect(cli(repo, 'cat-file', '-t', 'v1.1')).toBe('tag')
  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  await run({ op: 'pushTag', remote: 'origin', name: 'v1.1' })
  expect(cli(url, 'tag', '-l')).toBe('v1.1')
  await run({ op: 'tagDelete', name: 'v1' })
  await expect(run({ op: 'tagDelete', name: 'v1' })).rejects.toThrow(/不存在/)
  expect((await status()).tags.map((t) => t.name)).toEqual(['v1.1'])
}, 30000)

test('reads the tags of a commit, asks a remote about them, and deletes one only where it was read', async () => {
  await commit('one')
  const first = (await status()).head!
  await run({ op: 'tagCreate', name: 'light', hash: first })
  await run({ op: 'tagCreate', name: 'note', hash: first, message: 'release notes\n\nsecond paragraph' })
  await commit('two')
  const head = (await status()).head!
  await run({ op: 'tagCreate', name: 'later', hash: head })
  const info = await run({ op: 'tagInfo', hash: first })
  expect(info.map((t) => t.name).sort()).toEqual(['light', 'note'])
  const note = info.find((t) => t.name === 'note')!
  expect(note).toMatchObject({ annotated: true, message: 'release notes\n\nsecond paragraph', tagger: 'Tester' })
  expect(note.date).toMatch(/^\d{4}-/)
  expect(note.object).toBe(cli(repo, 'rev-parse', 'note'))
  expect(info.find((t) => t.name === 'light')).toMatchObject({ annotated: false, message: '', tagger: '', date: '' })
  expect((await run({ op: 'tagInfo', hash: head })).map((t) => t.name)).toEqual(['later'])

  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  await expect(run({ op: 'remoteTags', remote: 'nowhere', names: ['note'] })).rejects.toThrow(/远程不存在/)
  expect(await run({ op: 'remoteTags', remote: 'origin', names: ['note', 'light'] })).toEqual([])
  await run({ op: 'pushTag', remote: 'origin', name: 'note' })
  // The annotated tag is found by its tag object, as `tagInfo` names it, not by the commit it points at.
  expect(await run({ op: 'remoteTags', remote: 'origin', names: ['note', 'light'] })).toEqual([
    { name: 'note', object: note.object },
  ])

  await expect(run({ op: 'tagDeleteRemote', remote: 'origin', name: 'light' })).rejects.toThrow(/远程没有这个标签/)
  await run({ op: 'tagDeleteRemote', remote: 'origin', name: 'note' })
  expect(cli(url, 'tag', '-l')).toBe('')
  // The local tag stays.
  expect((await status()).tags.map((t) => t.name)).toContain('note')
}, 30000)

test('a tag cannot take the name of a local branch, which would make the name ambiguous', async () => {
  await commit('one')
  const head = (await status()).head!
  await run({ op: 'create', name: 'release' })
  await expect(run({ op: 'tagCreate', name: 'release', hash: head })).rejects.toThrow(/已有同名分支/)
  expect((await status()).tags).toEqual([])
  // The same for a name that is a remote-tracking branch.
  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  cli(repo, 'push', '-q', 'origin', 'main')
  cli(repo, 'fetch', '-q', 'origin')
  await expect(run({ op: 'tagCreate', name: 'origin/main', hash: head })).rejects.toThrow(/已有同名分支/)
  // A name that merely starts with a branch name is a different ref.
  await run({ op: 'tagCreate', name: 'release-1', hash: head })
  expect((await status()).tags.map((t) => t.name)).toEqual(['release-1'])
}, 30000)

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

test('parses upstream tracking counts', () => {
  expect(parseTrack('')).toEqual({ ahead: 0, behind: 0 })
  expect(parseTrack('ahead 2')).toEqual({ ahead: 2, behind: 0 })
  expect(parseTrack('ahead 3, behind 14')).toEqual({ ahead: 3, behind: 14 })
  expect(parseTrack('gone')).toEqual({ ahead: 0, behind: 0 })
})

test('history filters, diff context and whitespace, and file contents for previews', async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)
  writeFileSync(join(repo, 'long.txt'), lines.join('\n') + '\n')
  await run({ op: 'stage', files: ['long.txt'] })
  await run({ op: 'commit', message: 'Add long file' })
  await commit('Tweak file')
  cli(repo, '-c', 'user.name=Other', '-c', 'user.email=other@example.invalid', 'commit', '--allow-empty', '-m', 'Other work')
  expect((await run({ op: 'history', query: '', skip: 0, author: 'other' })).map((c) => c.subject)).toEqual(['Other work'])
  const touched = await run({ op: 'history', query: '', skip: 0, path: 'long.txt' })
  expect(touched).toMatchObject([{ subject: 'Add long file', graphParents: [], graphHead: true }])
  expect((await run({ op: 'history', query: 'TWEAK', skip: 0, days: 1 })).map((c) => c.subject)).toEqual(['Tweak file'])
  await expect(run({ op: 'history', query: '', skip: 0, path: '../outside' })).rejects.toThrow()
  const [latest] = await run({ op: 'history', query: '', skip: 0 })
  expect(latest).toMatchObject({ author: 'Other', committer: 'Other' })

  lines[19] = 'line  20'
  lines[30] = 'changed 31'
  writeFileSync(join(repo, 'long.txt'), lines.join('\n') + '\n')
  const narrow = await run({ op: 'diff', path: 'long.txt', side: 'work' })
  expect(narrow.match(/^@@/gm)).toHaveLength(2)
  const wide = await run({ op: 'diff', path: 'long.txt', side: 'work', context: 20 })
  expect(wide.match(/^@@/gm)).toHaveLength(1)
  expect(wide).toContain(' line 1\n')
  const spaced = await run({ op: 'diff', path: 'long.txt', side: 'work', ignoreSpace: true })
  expect(spaced.match(/^@@/gm)).toHaveLength(1)
  expect(spaced).not.toContain('line  20')

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])
  writeFileSync(join(repo, 'logo.png'), png)
  await run({ op: 'stage', files: ['logo.png'] })
  await run({ op: 'commit', message: 'Add logo' })
  const head = (await status()).head!
  expect(await run({ op: 'blob', path: 'logo.png', side: 'commit', hash: head })).toEqual({
    before: undefined,
    after: png.toString('base64'),
  })
  writeFileSync(join(repo, 'logo.png'), Buffer.from([1, 2]))
  expect(await run({ op: 'blob', path: 'logo.png', side: 'work' })).toEqual({
    before: png.toString('base64'),
    after: Buffer.from([1, 2]).toString('base64'),
  })
  await expect(run({ op: 'blob', path: '../x.png', side: 'work' })).rejects.toThrow()
})

test('lineStats counts unstaged and staged lines per file, binary and renamed files included', async () => {
  const lineStats = () => run({ op: 'lineStats', work: true, index: true })
  expect(await lineStats()).toEqual({ work: [], index: [] })
  writeFileSync(join(repo, 'text.txt'), 'one\ntwo\n')
  writeFileSync(join(repo, 'bin.dat'), Buffer.from([0, 1, 2]))
  await run({ op: 'stage', files: ['text.txt', 'bin.dat'] })
  await run({ op: 'commit', message: 'base' })

  writeFileSync(join(repo, 'text.txt'), 'one\nthree\nfour\n')
  writeFileSync(join(repo, 'bin.dat'), Buffer.from([0, 9, 9, 9]))
  writeFileSync(join(repo, 'untracked.txt'), 'new\n')
  const unstaged = await lineStats()
  expect(unstaged.work).toEqual(
    expect.arrayContaining([
      { path: 'text.txt', added: 2, removed: 1 },
      { path: 'bin.dat', added: -1, removed: -1 },
    ]),
  )
  expect(unstaged.work.map((c) => c.path)).not.toContain('untracked.txt')
  expect(unstaged.index).toEqual([])

  await run({ op: 'stage', files: ['text.txt'] })
  const staged = await lineStats()
  expect(staged.index).toEqual([{ path: 'text.txt', added: 2, removed: 1 }])
  expect(staged.work.map((c) => c.path)).toEqual(['bin.dat'])

  cli(repo, 'mv', '--', 'text.txt', 'renamed.txt')
  cli(repo, 'add', '-A')
  // A rename is keyed by its new path, and a binary file staged alongside it stays binary.
  const renamed = (await lineStats()).index
  expect(renamed.map((c) => c.path)).toEqual(expect.arrayContaining(['renamed.txt']))
  expect(renamed.every((c) => c.path !== '')).toBe(true)
  expect(renamed).toContainEqual({ path: 'bin.dat', added: -1, removed: -1 })
}, 30000)

test('lineStats reads only the sides it is asked for', async () => {
  writeFileSync(join(repo, 'text.txt'), 'one\n')
  await run({ op: 'stage', files: ['text.txt'] })
  await run({ op: 'commit', message: 'base' })
  writeFileSync(join(repo, 'text.txt'), 'one\ntwo\n')
  await run({ op: 'stage', files: ['text.txt'] })
  writeFileSync(join(repo, 'text.txt'), 'one\ntwo\nthree\n')

  expect(await run({ op: 'lineStats', work: false, index: false })).toEqual({ work: [], index: [] })
  expect(await run({ op: 'lineStats', work: true, index: false })).toEqual({
    work: [{ path: 'text.txt', added: 1, removed: 0 }],
    index: [],
  })
  expect(await run({ op: 'lineStats', work: false, index: true })).toEqual({
    work: [],
    index: [{ path: 'text.txt', added: 1, removed: 0 }],
  })
})

test('a failed switch does not pop an older stash when there was nothing to stash', async () => {
  const lib = join(base, 'lib')
  mkdirSync(lib)
  cli(lib, 'init', '-q')
  writeFileSync(join(lib, 'x'), '1')
  cli(lib, 'add', 'x')
  cli(lib, 'commit', '-qm', 'lib')
  await commit('one')
  cli(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib')
  cli(repo, 'commit', '-qm', 'submodule')
  cli(repo, 'worktree', 'add', '-q', join(base, 'other'), '-b', 'held')
  writeFileSync(join(repo, 'file'), 'kept aside')
  cli(repo, 'stash', 'push', '-q')
  // A change inside the submodule only: the status lists it, but stash has nothing to take.
  writeFileSync(join(repo, 'lib', 'x'), '2')
  await expect(run({ op: 'switch', name: 'held', stash: true })).rejects.toThrow()
  expect(cli(repo, 'stash', 'list')).toContain('stash@{0}')
  expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('one')
})

test('a commit any remote already has is not amended', async () => {
  const hub = join(base, 'hub.git')
  cli(base, 'init', '-q', '--bare', hub)
  await commit('one')
  cli(repo, 'remote', 'add', 'origin', hub)
  // No upstream is set: the page cannot tell that the commit left.
  cli(repo, 'push', '-q', 'origin', 'main')
  const head = cli(repo, 'rev-parse', 'HEAD')
  await expect(run({ op: 'commit', message: 'reworded', amend: true })).rejects.toThrow(/已推送/)
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(head)
})

test('the contents of secret files are not sent to an AI provider', async () => {
  const secret = ['.env', '.npmrc', 'credentials', 'conf/secrets.yaml', 'conf/key.p8', 'infra/prod.tfvars']
  mkdirSync(join(repo, 'conf'))
  mkdirSync(join(repo, 'infra'))
  for (const file of secret) writeFileSync(join(repo, file), 'hidden-value\n')
  writeFileSync(join(repo, 'secrets.ts'), 'visible-value\n')
  cli(repo, 'add', '-A')
  const { diff, files } = await git.staged(repo, false)
  expect(diff).not.toContain('hidden-value')
  expect(diff).toContain('visible-value')
  // The names still go: the message may have to say that such a file changed.
  for (const file of secret) expect(files).toContain(file)
})
