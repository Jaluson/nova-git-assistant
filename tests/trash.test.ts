import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { limits } from '../src/main/git/records'
import { sizeLimits } from '../src/main/git/trash'
import { tempRepo } from './repo'

// Discarded changes are kept first and can be brought back; with a real Git.
let t: ReturnType<typeof tempRepo>
const size = { ...sizeLimits }
beforeEach(() => {
  t = tempRepo('nova-trash-')
  t.commit('first', { 'a.txt': 'a\n', 'b.txt': 'b\n', 'dir/ü c.txt': 'c\n' })
})
afterEach(() => {
  Object.assign(limits, { keep: 50, days: 30 })
  Object.assign(sizeLimits, size)
  vi.useRealTimers()
  t.done()
})
const log = () => t.run({ op: 'trashLog' })

test('discarded files come back byte for byte', async () => {
  const bytes = Buffer.from([0, 255, 13, 10, 10, 13])
  t.put('a.txt', bytes)
  t.put('dir/ü c.txt', 'mixed\r\nends\n')
  await t.run({ op: 'discard', files: ['a.txt', 'dir/ü c.txt'] })
  expect(t.get('a.txt').toString()).toBe('a\n')
  const [entry] = await log()
  expect(entry).toMatchObject({ op: 'discard', branch: 'main' })
  expect([...entry.files].sort()).toEqual(['a.txt', 'dir/ü c.txt'])
  await t.run({ op: 'trashRestore', id: entry.id })
  expect(t.get('a.txt').equals(bytes)).toBe(true)
  expect(t.get('dir/ü c.txt').toString()).toBe('mixed\r\nends\n')
})

test('keeping changes leaves the index alone, and one file can be restored by itself', async () => {
  t.put('a.txt', 'staged\n')
  t.cli('add', 'a.txt')
  t.put('a.txt', 'work\n')
  t.put('b.txt', 'b work\n')
  await t.run({ op: 'discard', files: ['a.txt', 'b.txt'] })
  expect(t.get('a.txt').toString()).toBe('staged\n')
  expect(t.cli('diff', '--cached', '--name-only')).toBe('a.txt')
  const [entry] = await log()
  await t.run({ op: 'trashRestore', id: entry.id, files: ['b.txt'] })
  expect(t.get('a.txt').toString()).toBe('staged\n')
  expect(t.get('b.txt').toString()).toBe('b work\n')
  await expect(t.run({ op: 'trashRestore', id: entry.id, files: ['c.txt'] })).rejects.toThrow('没有该文件')
})

test('restoring over newer changes keeps those too', async () => {
  t.put('a.txt', 'one\n')
  await t.run({ op: 'discard', files: ['a.txt'] })
  const [first] = await log()
  t.put('a.txt', 'two\n')
  expect(await t.run({ op: 'trashDiff', id: first.id, path: 'a.txt' })).toMatch(/-two[\s\S]*\+one/)
  await t.run({ op: 'trashRestore', id: first.id })
  expect(t.get('a.txt').toString()).toBe('one\n')
  const [newer] = await log()
  expect(newer.op).toBe('trashRestore')
  await t.run({ op: 'trashRestore', id: newer.id })
  expect(t.get('a.txt').toString()).toBe('two\n')
})

test('a discarded selection of lines is kept as well', async () => {
  t.put('a.txt', 'a\nmore\n')
  const header = '@@ -1 +1,2 @@'
  const diff = await t.run({ op: 'diff', path: 'a.txt', side: 'work' })
  expect(diff).toContain(header)
  await t.run({ op: 'patch', path: 'a.txt', mode: 'discard', hunk: 0, from: 0, to: 1, header })
  expect(t.get('a.txt').toString()).toBe('a\n')
  const [entry] = await log()
  await t.run({ op: 'trashRestore', id: entry.id })
  expect(t.get('a.txt').toString()).toBe('a\nmore\n')
})

test('nothing is discarded when it cannot be kept', async () => {
  t.put('a.txt', 'precious\n')
  // The namespace is taken by a file, so no record can be written.
  t.put('.git/refs/nova', 'in the way')
  await expect(t.run({ op: 'discard', files: ['a.txt'] })).rejects.toThrow()
  expect(t.get('a.txt').toString()).toBe('precious\n')
  rmSync(join(t.repo, '.git/refs/nova'))
})

test('files too big to keep need an explicit yes, and the others are still kept', async () => {
  sizeLimits.file = 10
  t.put('a.txt', 'far too much text\n')
  t.put('b.txt', 'b2\n')
  const files: [string, string] = ['a.txt', 'b.txt']
  expect(await t.git.oversized(t.repo, files)).toEqual(['a.txt'])
  await expect(t.run({ op: 'discard', files })).rejects.toThrow('过大')
  expect(t.get('b.txt').toString()).toBe('b2\n')
  await t.run({ op: 'discard', files, lossy: true })
  expect((await log())[0].files).toEqual(['b.txt'])
})

test('a deleted file can be discarded: there is nothing to keep', async () => {
  rmSync(join(t.repo, 'a.txt'))
  await t.run({ op: 'discard', files: ['a.txt'] })
  expect(existsSync(join(t.repo, 'a.txt'))).toBe(true)
  expect(await log()).toEqual([])
})

test('an aborted merge gives back the resolutions made so far', async () => {
  t.cli('switch', '-qc', 'topic')
  t.commit('on topic', { 'a.txt': 'topic\n' })
  t.cli('switch', '-q', 'main')
  t.commit('on main', { 'a.txt': 'main\n' })
  t.fails('merge', 'topic')
  t.put('a.txt', 'half done\n')
  await t.run({ op: 'abort' })
  expect(t.get('a.txt').toString()).toBe('main\n')
  const [entry] = await log()
  expect(entry).toMatchObject({ op: 'abort', files: ['a.txt'] })
  await t.run({ op: 'trashRestore', id: entry.id })
  expect(t.get('a.txt').toString()).toBe('half done\n')
})

test('an aborted rebase also keeps what was staged and then edited or deleted', async () => {
  t.cli('config', 'core.autocrlf', 'true')
  t.cli('switch', '-qc', 'topic')
  t.commit('on topic', { 'a.txt': 'topic\r\n', 'b.txt': 'topic\r\n' })
  t.cli('switch', '-q', 'main')
  t.commit('on main', { 'a.txt': 'main\r\n', 'b.txt': 'main\r\n' })
  t.fails('rebase', 'topic')
  t.put('a.txt', 'staged\r\n')
  t.put('b.txt', 'staged b\r\n')
  t.cli('add', '.')
  t.put('a.txt', 'on disk\r\n')
  rmSync(join(t.repo, 'b.txt'))
  await t.run({ op: 'abort' })
  const [disk, staged] = await log()
  expect(disk).toMatchObject({ op: 'abort', files: ['a.txt'] })
  expect(staged).toMatchObject({ op: 'abortStaged', files: ['a.txt', 'b.txt'] })
  await t.run({ op: 'trashRestore', id: disk.id })
  expect(t.get('a.txt').toString()).toBe('on disk\r\n')
  await t.run({ op: 'trashRestore', id: staged.id })
  expect(t.get('a.txt').toString()).toBe('staged\r\n')
  expect(t.get('b.txt').toString()).toBe('staged b\r\n')
})

test('restoring over a file that is ignored by now keeps that one too', async () => {
  t.cli('switch', '-qc', 'topic')
  t.commit('on topic', { 'a.txt': 'topic\n', 'build.log': 'from topic\n' })
  t.cli('switch', '-q', 'main')
  t.commit('on main', { 'a.txt': 'main\n' })
  t.fails('merge', 'topic')
  await t.run({ op: 'abort' })
  const [entry] = await log()
  expect(entry.files).toContain('build.log')
  t.put('build.log', 'my own\n')
  t.put('.gitignore', '*.log\n')
  await t.run({ op: 'trashRestore', id: entry.id, files: ['build.log'] })
  expect(t.get('build.log').toString()).toBe('from topic\n')
  const [mine] = await log()
  expect(mine).toMatchObject({ op: 'trashRestore', files: ['build.log'] })
  await t.run({ op: 'trashRestore', id: mine.id })
  expect(t.get('build.log').toString()).toBe('my own\n')
})

test('restoring a file resolved by mistake puts it back in conflict while the merge runs', async () => {
  t.cli('switch', '-qc', 'topic')
  t.commit('on topic', { 'a.txt': 'topic\n' })
  t.cli('switch', '-q', 'main')
  t.commit('on main', { 'a.txt': 'main\n' })
  t.fails('merge', 'topic')
  const before = t.get('a.txt').toString()
  await t.run({ op: 'resolveOurs', files: ['a.txt'] })
  const conflicts = async () => (await t.run({ op: 'status' })).changes.filter((f) => f.conflict).map((f) => f.path)
  expect(await conflicts()).toEqual([])
  const [entry] = await log()
  expect(entry.op).toBe('resolveOurs')
  await t.run({ op: 'trashRestore', id: entry.id })
  expect(t.get('a.txt').toString()).toBe(before)
  expect(await conflicts()).toEqual(['a.txt'])
  // After the merge is over the same entry only gives the text back.
  await t.run({ op: 'resolveOurs', files: ['a.txt'] })
  t.cli('commit', '-qm', 'merged')
  await t.run({ op: 'trashRestore', id: entry.id })
  expect(await conflicts()).toEqual([])
})

test('old records are pruned by count and age, and clearing removes the rest', async () => {
  limits.keep = 2
  for (const text of ['1\n', '2\n', '3\n']) {
    t.put('a.txt', text)
    await t.run({ op: 'discard', files: ['a.txt'] })
  }
  expect(await log()).toHaveLength(2)
  limits.keep = 50
  limits.days = 1
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 86_400_000 })
  t.put('a.txt', '4\n')
  await t.run({ op: 'discard', files: ['a.txt'] })
  expect(await log()).toHaveLength(1)
  await t.run({ op: 'trashClear' })
  expect(await log()).toEqual([])
  expect(t.cli('for-each-ref', 'refs/nova')).toBe('')
})

test('records are never pushed and stay out of the history', async () => {
  t.put('a.txt', 'x\n')
  await t.run({ op: 'discard', files: ['a.txt'] })
  const hub = join(t.base, 'hub.git')
  t.cli('init', '-q', '--bare', hub)
  t.cli('push', '-q', '--all', hub)
  expect(t.cli('ls-remote', hub)).not.toContain('nova')
  expect(await t.run({ op: 'history', skip: 0, query: '' })).toHaveLength(1)
})

test('lost commits are those no branch, tag or stash has', async () => {
  const kept = t.cli('rev-parse', 'HEAD')
  expect(await t.run({ op: 'lostCommits' })).toEqual([])
  const lost = t.commit('will be lost', { 'a.txt': 'lost\n' })
  t.cli('reset', '-q', '--hard', kept)
  t.put('b.txt', 'stashed\n')
  t.cli('stash')
  const list = await t.run({ op: 'lostCommits' })
  expect(list.map((c) => [c.hash, c.subject])).toEqual([[lost, 'will be lost']])
  t.cli('tag', 'found', lost)
  expect(await t.run({ op: 'lostCommits' })).toEqual([])
})

test('a link in the place of a file is replaced, not written through, and every file comes back', async () => {
  t.put('a.txt', 'a edited\n')
  t.put('b.txt', 'b edited\n')
  await t.run({ op: 'discard', files: ['a.txt', 'b.txt'] })
  const [entry] = await log()
  // A junction needs no rights on Windows, and Node sees it as the link it is.
  const outside = join(t.base, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'kept.txt'), 'outside\n')
  rmSync(join(t.repo, 'b.txt'))
  symlinkSync(outside, join(t.repo, 'b.txt'), 'junction')
  expect(lstatSync(join(t.repo, 'b.txt')).isSymbolicLink()).toBe(true)
  await t.run({ op: 'trashRestore', id: entry.id })
  expect(t.get('a.txt').toString()).toBe('a edited\n')
  expect(lstatSync(join(t.repo, 'b.txt')).isFile()).toBe(true)
  expect(t.get('b.txt').toString()).toBe('b edited\n')
  expect(existsSync(join(outside, 'kept.txt'))).toBe(true)
  // The link was a change of its own, so it has a copy too.
  const [newer] = await log()
  expect(newer).toMatchObject({ op: 'trashRestore', files: ['b.txt'] })
})

test('a folder in the way of one file leaves all of them as they are', async () => {
  t.put('a.txt', 'a edited\n')
  t.put('b.txt', 'b edited\n')
  await t.run({ op: 'discard', files: ['a.txt', 'b.txt'] })
  const [entry] = await log()
  rmSync(join(t.repo, 'b.txt'))
  t.put('b.txt/inside.txt', 'x\n')
  await expect(t.run({ op: 'trashRestore', id: entry.id })).rejects.toThrow('文件夹挡住了')
  expect(t.get('a.txt').toString()).toBe('a\n')
  expect(t.get('b.txt/inside.txt').toString()).toBe('x\n')
})
