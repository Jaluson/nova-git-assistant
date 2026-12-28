import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git } from '../src/main/git'
import { committedLines, historyArgs, historyRefs, parseBlame } from '../src/main/git/query'
import type { Command, Result } from '../src/shared/ipc'

// Each case builds a repository with several Git processes; slow to start on Windows when the suite runs in parallel.
vi.setConfig({ testTimeout: 20_000 })

let base: string, repo: string, git: Git
const cli = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C) => git.execute(repo, c) as Promise<Result<C>>
const write = (name: string, text: string) => writeFileSync(join(repo, name), text)
function commit(message: string, date = '2024-01-01T00:00:00+00:00') {
  cli('add', '-A')
  execFileSync('git', ['commit', '-q', '-m', message], {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  })
  return cli('rev-parse', 'HEAD')
}
const history = (extra: Partial<Extract<Command, { op: 'history' }>> = {}) =>
  run({ op: 'history', skip: 0, query: '', ...extra }).then((l) => l.map((x) => x.subject))
const cliSubjects = (...args: string[]) => cli('log', '--format=%s', ...args).split('\n').filter(Boolean)

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'nova-query-'))
  repo = join(base, 'work space')
  mkdirSync(repo)
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(
    join(base, 'config'),
    '[init]\n defaultBranch = main\n[user]\n name = Tester\n email = tester@example.invalid\n[core]\n autocrlf = false\n',
  )
  git = new Git('git', new AbortController().signal, vi.fn())
  await git.init(repo)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('empty repository answers without failing', async () => {
  expect(await run({ op: 'fileHistory', path: 'a', skip: 0, follow: true })).toEqual([])
  expect(await history()).toEqual([])
})

test('search modes, regex and case', async () => {
  write('a.txt', 'alpha\n')
  commit('Add Alpha')
  write('a.txt', 'alpha\nbeta.gamma\n')
  commit('second change')
  write('a.txt', 'alpha\nbeta.gamma\nbetaXgamma\n')
  commit('third')
  // Message: case-insensitive by default, literal by default.
  expect(await history({ query: 'add alpha' })).toEqual(cliSubjects('-i', '--fixed-strings', '--grep=add alpha'))
  expect(await history({ query: 'add alpha', caseSensitive: true })).toEqual([])
  expect(await history({ query: 'Add Alpha', caseSensitive: true })).toEqual(['Add Alpha'])
  expect(await history({ query: 'sec.nd', regex: true })).toEqual(['second change'])
  expect(await history({ query: 'sec.nd' })).toEqual([])
  // Author, alone and together with the author filter.
  expect(await history({ query: 'tester', scope: 'author' })).toHaveLength(3)
  expect(await history({ query: 'nobody', scope: 'author' })).toEqual([])
  expect(await history({ query: 'tester', scope: 'author', author: 'example.invalid' })).toHaveLength(3)
  expect(await history({ query: 'tester', scope: 'author', author: 'nobody' })).toEqual([])
  expect(await history({ query: 'second', author: 'nobody' })).toEqual([])
  // Code: -S is literal, -G is a pattern; case follows the switch.
  expect(await history({ query: 'beta.gamma', scope: 'code' })).toEqual(cliSubjects('-Sbeta.gamma'))
  expect(await history({ query: 'beta.gamma', scope: 'code' })).toEqual(['second change'])
  expect(await history({ query: 'beta.gamma', scope: 'code', regex: true })).toEqual(['third', 'second change'])
  expect(await history({ query: 'BETA.GAMMA', scope: 'code', caseSensitive: true })).toEqual([])
  expect(await history({ query: 'BETA.GAMMA', scope: 'code' })).toEqual(['second change'])
  // Nothing new set: the original behavior.
  expect(historyArgs({ op: 'history', skip: 0, query: 'x', author: 'y' })).toEqual([
    '-i',
    '--fixed-strings',
    '--grep=x',
    '--author=y',
  ])
})

test('hidden branches, first parent', async () => {
  write('a.txt', '1\n')
  commit('base')
  cli('checkout', '-q', '-b', 'side/x')
  write('b.txt', 'b\n')
  commit('on side')
  cli('checkout', '-q', 'main')
  write('c.txt', 'c\n')
  commit('on main')
  expect(await history()).toHaveLength(3)
  expect(await history({ hidden: ['side/x'] })).toEqual(['on main', 'base'])
  expect(await history({ hidden: ['side/x'], current: true })).toEqual(['on main', 'base'])
  expect(historyRefs({ op: 'history', skip: 0, query: '', current: true, hidden: ['a'] }, false)).toEqual([])
  expect(() => historyRefs({ op: 'history', skip: 0, query: '', hidden: ['-bad'] }, false)).toThrow('无效')
  // A remote branch is hidden by its remote/name.
  cli('update-ref', 'refs/remotes/origin/feat', cli('rev-parse', 'side/x'))
  expect(await history()).toContain('on side')
  cli('branch', '-D', 'side/x')
  expect(await history()).toContain('on side')
  expect(await history({ hidden: ['origin/feat'] })).not.toContain('on side')
  // First parent skips what a merge brought in.
  cli('checkout', '-q', '-b', 'topic')
  write('d.txt', 'd\n')
  commit('topic work')
  cli('checkout', '-q', 'main')
  write('e.txt', 'e\n')
  commit('main again')
  cli('merge', '-q', '--no-ff', '-m', 'merge topic', 'topic')
  expect(await history({ current: true, firstParent: true })).toEqual(cliSubjects('--first-parent', 'HEAD'))
  expect(await history({ current: true, firstParent: true })).not.toContain('topic work')
  expect(await history({ current: true })).toContain('topic work')
})

test('contains lists local, remote and tags', async () => {
  write('a.txt', '1\n')
  const first = commit('one')
  cli('branch', 'old')
  cli('tag', 'v1')
  cli('tag', '-a', 'v2', '-m', 'annotated')
  write('a.txt', '2\n')
  const second = commit('two')
  cli('update-ref', 'refs/remotes/origin/main', second)
  cli('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  expect(await run({ op: 'contains', hash: first })).toEqual({
    branches: ['main', 'old'],
    remotes: ['origin/main'],
    tags: ['v1', 'v2'],
    more: false,
  })
  expect(await run({ op: 'contains', hash: second })).toEqual({
    branches: ['main'],
    remotes: ['origin/main'],
    tags: [],
    more: false,
  })
  // Cap per kind.
  const updates = Array.from({ length: 205 }, (_, i) => `create refs/heads/b${String(i).padStart(3, '0')} ${second}\n`).join('')
  execFileSync('git', ['update-ref', '--stdin'], { cwd: repo, input: updates })
  const many = await run({ op: 'contains', hash: second })
  expect(many.branches).toHaveLength(200)
  expect(many.more).toBe(true)
})

test('file history follows renames, pages, and reports binary files', async () => {
  write('old.txt', 'a\nb\nc\nd\ne\nf\ng\nh\n')
  const c1 = commit('create', '2024-01-01T00:00:00+00:00')
  cli('mv', 'old.txt', 'new.txt')
  const c2 = commit('rename', '2024-01-02T00:00:00+00:00')
  write('new.txt', 'a\nb\nc\nd\ne\nf\ng\nh\ni\n')
  const c3 = commit('append', '2024-01-03T00:00:00+00:00')
  write('other.txt', 'x\n')
  commit('unrelated', '2024-01-04T00:00:00+00:00')
  const list = await run({ op: 'fileHistory', path: 'new.txt', skip: 0, follow: true })
  expect(list.map((e) => e.hash)).toEqual([c3, c2, c1])
  expect(list.map((e) => e.hash)).toEqual(cli('log', '--follow', '--format=%H', '--', 'new.txt').split('\n'))
  expect(list[0]).toMatchObject({ path: 'new.txt', status: 'M', added: 1, removed: 0, subject: 'append', author: 'Tester' })
  expect(list[1]).toMatchObject({ path: 'new.txt', oldPath: 'old.txt', status: 'R', added: 0, removed: 0 })
  expect(list[2]).toMatchObject({ path: 'old.txt', status: 'A', added: 8, removed: 0 })
  expect(list[1].oldPath).toBe('old.txt')
  // Without follow the history stops at the rename.
  const plain = await run({ op: 'fileHistory', path: 'new.txt', skip: 0, follow: false })
  expect(plain.map((e) => e.hash)).toEqual([c3, c2])
  // Pages of 50.
  // 55 commits through fast-import: far quicker than 55 times add and commit.
  const stream = Array.from(
    { length: 55 },
    (_, i) =>
      `commit refs/heads/main\ncommitter T <t@example.invalid> ${1710000000 + i} +0000\ndata ${('n' + i).length}\nn${i}\nM 100644 inline count.txt\ndata ${(i + '\n').length}\n${i}\n\n`,
  ).join('')
  execFileSync('git', ['fast-import', '--quiet', '--force'], { cwd: repo, input: stream })
  cli('reset', '-q', '--hard')
  const page1 = await run({ op: 'fileHistory', path: 'count.txt', skip: 0, follow: false })
  const page2 = await run({ op: 'fileHistory', path: 'count.txt', skip: 50, follow: false })
  expect(page1).toHaveLength(50)
  expect(page2).toHaveLength(5)
  expect(page1[0].subject).toBe('n54')
  expect(page2[4].subject).toBe('n0')
  // Binary content has no line counts.
  writeFileSync(join(repo, 'bin.dat'), Buffer.from([0, 1, 2, 3, 0, 255]))
  commit('binary')
  const [bin] = await run({ op: 'fileHistory', path: 'bin.dat', skip: 0, follow: true })
  expect(bin).toMatchObject({ path: 'bin.dat', status: 'A', added: -1, removed: -1 })
  await expect(run({ op: 'fileHistory', path: '../x', skip: 0, follow: true })).rejects.toThrow('无效的文件路径')
})

test('line history', async () => {
  write('f.txt', 'one\ntwo\nthree\nfour\n')
  const c1 = commit('create')
  write('f.txt', 'one\nTWO\nthree\nfour\n')
  const c2 = commit('upper two')
  write('f.txt', 'zero\none\nTWO\nthree\nfour\n')
  commit('prepend')
  const out = await run({ op: 'lineHistory', path: 'f.txt', from: 3, to: 3 })
  expect(out.map((e) => e.commit.hash)).toEqual([c2, c1])
  expect(out[0].commit.subject).toBe('upper two')
  expect(out[0].diff).toContain('-two')
  expect(out[0].diff).toContain('+TWO')
  expect(out[1].diff).toContain('+two')
  const cliOut = cli('log', '-L3,3:f.txt', '--format=%H', '-s')
  expect(out.map((e) => e.commit.hash)).toEqual(cliOut.split('\n').filter(Boolean))
  // At an older commit.
  const old = await run({ op: 'lineHistory', path: 'f.txt', from: 2, to: 2, hash: c2 })
  expect(old.map((e) => e.commit.hash)).toEqual([c2, c1])
  await expect(run({ op: 'lineHistory', path: 'missing.txt', from: 1, to: 1 })).rejects.toThrow()
  await expect(run({ op: 'lineHistory', path: 'a/../f.txt', from: 1, to: 1 })).rejects.toThrow('无效的文件路径')
})

test('blame: groups, commits, ignore, moves and uncommitted lines', async () => {
  write('b.txt', 'l1\nl2\nl3\nl4\n')
  const c1 = commit('first', '2024-01-01T10:00:00+08:00')
  write('b.txt', 'l1\nL2\nl3\nl4\n')
  const c2 = commit('change two', '2024-02-01T10:00:00+00:00')
  const res = await run({ op: 'blame', path: 'b.txt', moves: false })
  expect(res.lines).toEqual(['l1', 'L2', 'l3', 'l4'])
  expect(res.groups).toEqual([
    { hash: c1, start: 1, count: 1, origStart: 1, origPath: 'b.txt' },
    { hash: c2, start: 2, count: 1, origStart: 2, origPath: 'b.txt' },
    { hash: c1, start: 3, count: 2, origStart: 3, origPath: 'b.txt' },
  ])
  expect(res.commits[c1]).toMatchObject({ author: 'Tester', date: '2024-01-01T10:00:00+08:00', summary: 'first' })
  expect(res.commits[c1].previous).toBeUndefined()
  expect(res.commits[c2].previous).toEqual({ hash: c1, path: 'b.txt' })
  // Same as the command line.
  expect(cli('blame', '-s', 'b.txt').split('\n').map((l) => l.replace(/^\^/, '').slice(0, 7))).toEqual(
    res.groups.flatMap((g) => Array<string>(g.count).fill(g.hash.slice(0, 7))),
  )
  // At an older commit, the later change is not there.
  const atOld = await run({ op: 'blame', path: 'b.txt', hash: c1, moves: false })
  expect(atOld.groups).toEqual([{ hash: c1, start: 1, count: 4, origStart: 1, origPath: 'b.txt' }])
  // Ignore a reformatting commit.
  write('b.txt', 'l1\n  L2\nl3\nl4\n')
  const fmt = commit('reformat')
  const plain = await run({ op: 'blame', path: 'b.txt', moves: false })
  expect(plain.groups.find((g) => g.start === 2)?.hash).toBe(fmt)
  const ignored = await run({ op: 'blame', path: 'b.txt', moves: false, ignore: [fmt] })
  expect(ignored.groups.find((g) => g.start === 2)?.hash).toBe(c2)
  // Uncommitted lines of the working tree.
  write('b.txt', 'l1\n  L2\nnew\nl3\nl4\n')
  const dirty = await run({ op: 'blame', path: 'b.txt', moves: false })
  const zero = dirty.groups.find((g) => g.start === 3)!
  expect(zero.count).toBe(1)
  expect(dirty.commits[zero.hash]).toMatchObject({ uncommitted: true })
  expect(dirty.commits[c1].uncommitted).toBeUndefined()
  expect(dirty.lines[2]).toBe('new')
  await expect(run({ op: 'blame', path: '..\\x', moves: false })).rejects.toThrow('无效的文件路径')
})

test('blame -M -C follows moved lines across files', async () => {
  const block = Array.from({ length: 8 }, (_, i) => `function line${i}() { return ${i} }`).join('\n') + '\n'
  write('src.txt', block)
  const origin = commit('write block')
  cli('rm', '-q', '--cached', 'src.txt')
  write('src.txt', 'something else entirely\n')
  write('dst.txt', block)
  commit('move block')
  const plain = await run({ op: 'blame', path: 'dst.txt', moves: false })
  const moved = await run({ op: 'blame', path: 'dst.txt', moves: true })
  expect(plain.groups[0].hash).not.toBe(origin)
  expect(moved.groups[0]).toMatchObject({ hash: origin, count: 8, origPath: 'src.txt' })
})

test('parseBlame handles large output quickly', () => {
  const h = 'a'.repeat(40)
  const rows: string[] = []
  for (let i = 1; i <= 10000; i++) {
    rows.push(`${h} ${i} ${i}${i === 1 ? ' 10000' : ''}`)
    if (i === 1) rows.push('author A', 'author-time 1700000000', 'author-tz -0130', 'summary s', 'filename f')
    rows.push(`\tline ${i}`)
  }
  const t = Date.now()
  const out = parseBlame(rows.join('\n') + '\n')
  expect(Date.now() - t).toBeLessThan(1000)
  expect(out.lines).toHaveLength(10000)
  expect(out.groups).toEqual([{ hash: h, start: 1, count: 10000, origStart: 1, origPath: 'f' }])
  expect(out.commits[h].date).toBe('2023-11-14T20:43:20-01:30')
})

test('compareRange, rangeFileDiff and rangeDiff', async () => {
  write('a.txt', 'a1\n')
  write('b.txt', 'b1\n')
  const c1 = commit('one')
  write('a.txt', 'a1\na2\n')
  cli('mv', 'b.txt', 'c.txt')
  const c2 = commit('two')
  write('a.txt', 'a1\na2\na3\n')
  const c3 = commit('three')
  const range = await run({ op: 'compareRange', from: c1, to: c3 })
  expect(range.commits.map((c) => c.hash)).toEqual([c3, c2])
  expect(range.more).toBe(false)
  expect(range.files).toEqual([
    { path: 'a.txt', status: 'M', added: 2, removed: 0 },
    { path: 'c.txt', oldPath: 'b.txt', status: 'R', added: 0, removed: 0 },
  ])
  expect(cli('diff', '--name-status', '-M', c1, c3).split('\n')).toHaveLength(2)
  // Against the working tree: tracked changes only, no untracked files.
  write('a.txt', 'a1\na2\na3\nwork\n')
  write('untracked.txt', 'u\n')
  const work = await run({ op: 'compareRange', from: c3, to: 'work' })
  expect(work.commits).toEqual([])
  expect(work.files).toEqual([{ path: 'a.txt', status: 'M', added: 1, removed: 0 }])
  const diff = await run({ op: 'rangeFileDiff', from: c1, to: c3, path: 'a.txt' })
  expect(diff).toBe(cli('diff', '--no-ext-diff', '--no-color', c1, c3, '--', 'a.txt') + '\n')
  expect(await run({ op: 'rangeFileDiff', from: c3, to: 'work', path: 'a.txt', context: 0 })).toContain('+work')
  expect(await run({ op: 'rangeFileDiff', from: c1, to: c3, path: 'c.txt', oldPath: 'b.txt' })).toContain('rename from b.txt')
  await expect(run({ op: 'rangeFileDiff', from: c1, to: c3, path: '../a' })).rejects.toThrow('无效的文件路径')
  // Over the size limit.
  write('big.txt', 'x\n')
  const c4 = commit('small')
  write('big.txt', Array.from({ length: 10100 }, (_, i) => `line ${i}`).join('\n') + '\n')
  const c5 = commit('big')
  await expect(run({ op: 'rangeFileDiff', from: c4, to: c5, path: 'big.txt' })).rejects.toThrow('差异超过')
  // Range-diff of a rewrite.
  cli('checkout', '-q', '-b', 'rewritten', c1)
  write('a.txt', 'a1\na2 edited\n')
  const r1 = commit('two')
  const text = await run({ op: 'rangeDiff', base: c1, before: c2, after: r1 })
  expect(text).toBe(cli('range-diff', '--no-color', `${c1}..${c2}`, `${c1}..${r1}`) + '\n')
  expect(text).toContain('two')
})

test('signature: unsigned commits answer none without gpg', async () => {
  write('a.txt', '1\n')
  const c1 = commit('plain')
  const { signature } = await import('../src/main/git/query')
  const ctx = { git: async (args: string[]) => cli(...args) } as Parameters<typeof signature>[0]
  expect(await signature(ctx, c1)).toEqual({ state: 'none', signer: '' })
  expect(await run({ op: 'detail', hash: c1 })).not.toHaveProperty('signature.state', 'good')
})

test('commit-graph can be written', async () => {
  write('a.txt', '1\n')
  commit('one')
  const { writeCommitGraph } = await import('../src/main/git/query')
  await writeCommitGraph({ git: async (args: string[]) => cli(...args) } as Parameters<typeof writeCommitGraph>[0])
  expect(cli('commit-graph', 'verify')).toBe('')
})

test('file history that follows renames goes on where the page before ended', async () => {
  // Two commits elsewhere between any two of the file's: skipping must count the file's commits only.
  const stream = Array.from({ length: 180 }, (_, i) => {
    const file = i % 3 ? 'elsewhere.txt' : 'count.txt'
    return `commit refs/heads/main\ncommitter T <t@example.invalid> ${1710000000 + i} +0000\ndata ${('n' + i).length}\nn${i}\nM 100644 inline ${file}\ndata ${(i + '\n').length}\n${i}\n\n`
  }).join('')
  execFileSync('git', ['fast-import', '--quiet', '--force'], { cwd: repo, input: stream })
  cli('reset', '-q', '--hard')
  const page1 = await run({ op: 'fileHistory', path: 'count.txt', skip: 0, follow: true })
  const page2 = await run({ op: 'fileHistory', path: 'count.txt', skip: 50, follow: true })
  expect(page1).toHaveLength(50)
  expect(page2).toHaveLength(10)
  expect([...page1, ...page2].map((e) => e.hash)).toEqual(cli('log', '--follow', '--format=%H', '--', 'count.txt').split('\n'))
})

test('file history of a commit on another branch is read from that commit', async () => {
  write('a.txt', '1\n')
  const base = commit('base')
  cli('checkout', '-q', '-b', 'topic')
  write('new.txt', 'x\n')
  const added = commit('add new')
  cli('checkout', '-q', 'main')
  write('a.txt', '2\n')
  const tip = commit('main again')
  const of = async (path: string, hash?: string) => (await run({ op: 'fileHistory', path, skip: 0, follow: true, hash })).map((e) => e.hash)
  expect(await of('new.txt')).toEqual([])
  expect(await of('new.txt', added)).toEqual([added])
  // A commit HEAD leads to: the newer ones stay in the list.
  expect(await of('a.txt', base)).toEqual([tip, base])
})

test('line history of the working tree file looks up the same lines in HEAD', async () => {
  const text = Array.from({ length: 10 }, (_, i) => `line ${i + 1}\n`)
  write('a.txt', text.join(''))
  commit('create')
  write('a.txt', text.with(7, 'line 8 changed\n').join(''))
  const changed = commit('change line 8')
  // Three uncommitted lines on top: line 8 of HEAD is line 11 now.
  write('a.txt', 'new\nnew\nnew\n' + text.with(7, 'line 8 changed\n').join(''))
  const list = await run({ op: 'lineHistory', path: 'a.txt', from: 11, to: 11 })
  expect(list.map((e) => e.commit.subject)).toEqual(['change line 8', 'create'])
  expect(list[0]!.commit.hash).toBe(changed)
  expect(await run({ op: 'lineHistory', path: 'a.txt', from: 1, to: 3 })).toEqual([])
})

test('committedLines passes over added, removed and changed lines', () => {
  // Lines 1-2 added on top, old line 5 removed, old line 8 changed.
  const diff = '@@ -0,0 +1,2 @@\n+a\n+b\n@@ -5 +6,0 @@\n-x\n@@ -8 +9 @@\n-y\n+z\n'
  expect(committedLines(diff, 1, 2)).toBeUndefined()
  expect(committedLines(diff, 3, 6)).toEqual({ from: 1, to: 4 })
  expect(committedLines(diff, 7, 7)).toEqual({ from: 6, to: 6 })
  expect(committedLines(diff, 9, 9)).toBeUndefined()
  expect(committedLines(diff, 2, 10)).toEqual({ from: 1, to: 9 })
  expect(committedLines('', 4, 5)).toEqual({ from: 4, to: 5 })
})
