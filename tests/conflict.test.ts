import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { splitMerge } from '../src/main/git/conflict'
import type { Conflict } from '../src/shared/ipc'
import { tempRepo } from './repo'

// Reading conflicts block by block and saving their resolution, with a real Git.
let t: ReturnType<typeof tempRepo>
beforeEach(() => void (t = tempRepo('nova-conflict-')))
afterEach(() => t.done())

/** `main` and `topic` both change what `base` holds; the merge of topic stops at the conflict. */
function conflict(base: Record<string, string | Buffer>, main: () => void, topic: () => void) {
  t.commit('base', base)
  t.cli('switch', '-qc', 'topic')
  topic()
  t.commit('on topic')
  t.cli('switch', '-q', 'main')
  main()
  t.commit('on main')
  t.fails('merge', 'topic')
}
const read = async (path: string) => {
  const c: Conflict = await t.run({ op: 'conflict', path })
  return c
}
const textOf = (c: Conflict) => {
  if (c.kind !== 'text') throw new Error('expected text, got: ' + c.reason)
  return c
}
/** The file with every conflict settled by `pick`. */
const settle = (c: Conflict, pick: 'ours' | 'theirs') => textOf(c).segments.map((s) => (s.kind === 'same' ? s.text : s[pick])).join('')
const conflicted = async () => (await t.run({ op: 'status' })).changes.filter((f) => f.conflict).map((f) => f.path)

test('merge output splits into agreed text and conflicts, whatever the text looks like', () => {
  const m = (c: string) => c.repeat(20)
  const text = `a\n<<<<<<< in the file\n${m('<')} ours\nx\n=======\n${m('|')} base\n${m('=')}\ny\n${m('>')} theirs\nz`
  expect(splitMerge(text, 20)).toEqual([
    { kind: 'same', text: 'a\n<<<<<<< in the file\n' },
    { kind: 'conflict', ours: 'x\n=======\n', base: '', theirs: 'y\n' },
    { kind: 'same', text: 'z' },
  ])
})

test('blocks are read, resolved and staged', async () => {
  const lines = (a: string, b: string) => `one\n${a}\nthree\nfour\nfive\nsix\nseven\n${b}\nnine\n`
  conflict({ 'a.txt': lines('two', 'eight') }, () => t.put('a.txt', lines('two main', 'eight main')), () => t.put('a.txt', lines('two topic', 'eight topic')))
  const c = textOf(await read('a.txt'))
  expect(c.segments.map((s) => s.kind)).toEqual(['same', 'conflict', 'same', 'conflict', 'same'])
  expect(c.segments[1]).toEqual({ kind: 'conflict', ours: 'two main\n', base: 'two\n', theirs: 'two topic\n' })
  expect(c).toMatchObject({ edited: false, eol: '\n', ours: true, theirs: true })
  await t.run({ op: 'resolveText', path: 'a.txt', text: lines('two main', 'eight topic'), fingerprint: c.fingerprint })
  expect(t.get('a.txt').toString()).toBe(lines('two main', 'eight topic'))
  expect(await conflicted()).toEqual([])
  // Nothing of the user's was lost, so there is nothing to bring back.
  expect(await t.run({ op: 'trashLog' })).toEqual([])
})

test('line endings, a byte order mark and a missing last line break survive', async () => {
  const text = (v: string) => `\uFEFFone\r\n${v}`
  conflict({ 'a.txt': text('two') }, () => t.put('a.txt', text('main')), () => t.put('a.txt', text('topic')))
  const c = textOf(await read('a.txt'))
  expect(c.eol).toBe('\r\n')
  expect(c.edited).toBe(false)
  expect(settle(c, 'ours')).toBe(text('main'))
  expect(settle(c, 'theirs')).toBe(text('topic'))
  await t.run({ op: 'resolveText', path: 'a.txt', text: settle(c, 'theirs'), fingerprint: c.fingerprint })
  expect(t.get('a.txt').equals(Buffer.from(text('topic')))).toBe(true)
})

test('files with converted line endings are read as they are on disk', async () => {
  t.put('.gitattributes', '*.txt text eol=crlf\n')
  conflict({ 'a.txt': 'one\r\ntwo\r\n' }, () => t.put('a.txt', 'one\r\nmain\r\n'), () => t.put('a.txt', 'one\r\ntopic\r\n'))
  const c = textOf(await read('a.txt'))
  expect(c).toMatchObject({ eol: '\r\n', edited: false })
  expect(settle(c, 'ours')).toBe('one\r\nmain\r\n')
})

test('text that looks like conflict markers stays text', async () => {
  const doc = (v: string) => `Title\n=======\n<<<<<<<<<< not a marker\n${v}\n`
  conflict({ 'a.md': doc('x') }, () => t.put('a.md', doc('main')), () => t.put('a.md', doc('topic')))
  expect(settle(await read('a.md'), 'theirs')).toBe(doc('topic'))
})

test('both sides adding a file is a conflict without a base', async () => {
  conflict({ 'x.txt': 'x\n' }, () => t.put('new.txt', 'main\n'), () => t.put('new.txt', 'topic\n'))
  expect(settle(await read('new.txt'), 'ours')).toBe('main\n')
})

test('binary, non-UTF-8 and filtered files are resolved as a whole', async () => {
  t.put('.gitattributes', '*.big filter=lfs\n')
  conflict(
    { 'a.bin': Buffer.from([0, 1]), 'b.txt': Buffer.from([0xc4, 0xe3, 10]), 'c.big': 'x\n' },
    () => (t.put('a.bin', Buffer.from([0, 2])), t.put('b.txt', Buffer.from([0xba, 0xc3, 10])), t.put('c.big', 'main\n')),
    () => (t.put('a.bin', Buffer.from([0, 3])), t.put('b.txt', Buffer.from([0xce, 0xd2, 10])), t.put('c.big', 'topic\n')),
  )
  expect(await read('a.bin')).toMatchObject({ kind: 'whole', reason: expect.stringContaining('UTF-8') })
  expect(await read('b.txt')).toMatchObject({ kind: 'whole', reason: expect.stringContaining('UTF-8') })
  expect(await read('c.big')).toMatchObject({ kind: 'whole', reason: expect.stringContaining('过滤器') })
  await t.run({ op: 'resolveTheirs', files: ['a.bin'] })
  expect([...t.get('a.bin')]).toEqual([0, 3])
})

test('a file deleted on one side can be kept or deleted', async () => {
  conflict(
    { 'a.txt': 'a\n', 'b.txt': 'b\n' },
    () => (t.cli('rm', '-q', 'a.txt', 'b.txt'), undefined),
    () => (t.put('a.txt', 'a topic\n'), t.put('b.txt', 'b topic\n')),
  )
  expect(await read('a.txt')).toMatchObject({ kind: 'whole', ours: false, theirs: true })
  await t.run({ op: 'resolveTheirs', files: ['a.txt'] })
  expect(t.get('a.txt').toString()).toBe('a topic\n')
  await t.run({ op: 'resolveOurs', files: ['b.txt'] })
  expect(existsSync(join(t.repo, 'b.txt'))).toBe(false)
  expect(await conflicted()).toEqual([])
})

test('a mixed choice for several files takes each one the right way', async () => {
  conflict(
    { 'a.txt': 'a\n', 'b.txt': 'b\n' },
    () => (t.cli('rm', '-q', 'a.txt'), t.put('b.txt', 'b main\n')),
    () => (t.put('a.txt', 'a topic\n'), t.put('b.txt', 'b topic\n')),
  )
  await t.run({ op: 'resolveOurs', files: ['a.txt', 'b.txt'] })
  expect(existsSync(join(t.repo, 'a.txt'))).toBe(false)
  expect(t.get('b.txt').toString()).toBe('b main\n')
})

test('changes made elsewhere are noticed, never overwritten unseen, and kept', async () => {
  conflict({ 'a.txt': 'a\n' }, () => t.put('a.txt', 'main\n'), () => t.put('a.txt', 'topic\n'))
  const first = await read('a.txt')
  t.put('a.txt', 'by hand\n')
  await expect(t.run({ op: 'resolveText', path: 'a.txt', text: 'x\n', fingerprint: first.fingerprint })).rejects.toThrow('又有改动')
  expect(t.get('a.txt').toString()).toBe('by hand\n')
  const again = textOf(await read('a.txt'))
  expect(again).toMatchObject({ edited: true, current: 'by hand\n' })
  await t.run({ op: 'resolveText', path: 'a.txt', text: 'x\n', fingerprint: again.fingerprint })
  const [kept] = await t.run({ op: 'trashLog' })
  expect(kept).toMatchObject({ op: 'resolveText', files: ['a.txt'] })
  await expect(t.run({ op: 'conflict', path: 'a.txt' })).rejects.toThrow('没有冲突')
})

test('paths outside the repository are refused', async () => {
  await expect(t.run({ op: 'conflict', path: '../a.txt' })).rejects.toThrow('无效的文件路径')
  await expect(t.run({ op: 'resolveText', path: '.git/config', text: '', fingerprint: '0'.repeat(64) })).rejects.toThrow('无效的文件路径')
})

test('the sides are named after the branches, also in a rebase, where they are reversed', async () => {
  conflict({ 'a.txt': 'a\n' }, () => t.put('a.txt', 'main\n'), () => t.put('a.txt', 'topic\n'))
  expect((await t.run({ op: 'status' })).sides).toEqual({ ours: 'main', theirs: 'topic' })
  t.cli('merge', '--abort')
  expect((await t.run({ op: 'status' })).sides).toBeUndefined()
  t.cli('switch', '-q', 'topic')
  t.fails('rebase', 'main')
  // Git's "ours" is now main, the branch being rebased onto; "theirs" is the user's own topic.
  expect((await t.run({ op: 'status' })).sides).toEqual({ ours: 'main', theirs: 'topic', kind: 'rebase' })
  expect(settle(await read('a.txt'), 'theirs')).toBe('topic\n')
  t.cli('rebase', '--abort')
  t.cli('switch', '-q', 'main')
  t.fails('cherry-pick', 'topic')
  expect((await t.run({ op: 'status' })).sides).toEqual({ ours: 'main', theirs: expect.stringContaining('on topic') })
})
