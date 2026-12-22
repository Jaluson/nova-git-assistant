import { afterEach, beforeEach, expect, test } from 'vitest'
import { ignoreRule } from '../src/shared/ignoreRule'
import { tempRepo } from './repo'

// Ignoring untracked files and stashing only some files, with a real Git.
let t: ReturnType<typeof tempRepo>
beforeEach(() => {
  t = tempRepo('nova-ignore-')
  t.commit('first', { 'a.txt': 'a\n', 'b.txt': 'b\n' })
})
afterEach(() => t.done())
const changes = async () => (await t.run({ op: 'status' })).changes.map((c) => c.path).sort()

test('rules name the file, its extension or its folder', () => {
  expect(ignoreRule('dir/a.log', 'file')).toBe('/dir/a.log')
  expect(ignoreRule('dir/a.tar.gz', 'extension')).toBe('*.gz')
  expect(ignoreRule('x/y/a.log', 'folder')).toBe('/x/y/')
  expect(ignoreRule('a[1]*? ', 'file')).toBe('/a\\[1]\\*\\?\\ ')
  for (const name of ['Makefile', '.env', 'dir/.env', 'a.']) expect(ignoreRule(name, 'extension')).toBeUndefined()
  expect(ignoreRule('a.log', 'folder')).toBeUndefined()
})

test('special characters are taken literally, and only the chosen file disappears', async () => {
  for (const name of ['a[1].txt', 'a1.txt', '#note', '!bang', 'ü é.txt']) t.put(name, 'x')
  await t.run({ op: 'ignore', files: ['a[1].txt', '#note', '!bang', 'ü é.txt'], what: 'file' })
  expect(await changes()).toEqual(['.gitignore', 'a1.txt'])
})

test('line endings and a missing last line break are respected, and no rule is added twice', async () => {
  t.put('.gitignore', '*.tmp\r\n/old')
  t.put('x/one.log', '1')
  t.put('two.log', '2')
  await t.run({ op: 'ignore', files: ['two.log'], what: 'extension' })
  expect(t.get('.gitignore').toString()).toBe('*.tmp\r\n/old\r\n*.log\r\n')
  expect(await changes()).toEqual(['.gitignore'])
  t.put('dir/three.md', '3')
  await t.run({ op: 'ignore', files: ['dir/three.md'], what: 'folder' })
  expect(await changes()).toEqual(['.gitignore'])
  await expect(t.run({ op: 'ignore', files: ['a.txt'], what: 'file' })).rejects.toThrow('未跟踪')
  await expect(t.run({ op: 'ignore', files: ['../x'], what: 'file' })).rejects.toThrow('无效的文件路径')
})

test('only the chosen files are stashed, untracked and staged ones included', async () => {
  t.put('a.txt', 'a changed\n')
  t.put('b.txt', 'b staged\n')
  t.cli('add', 'b.txt')
  t.put('new.txt', 'new\n')
  t.put('other.txt', 'other\n')
  await t.run({ op: 'stashPush', untracked: false, files: ['a.txt', 'new.txt'], message: 'part' })
  expect(await changes()).toEqual(['b.txt', 'other.txt'])
  expect(t.cli('diff', '--cached', '--name-only')).toBe('b.txt')
  const [stash] = (await t.run({ op: 'status' })).stashes
  expect(stash.message).toContain('part')
  await t.run({ op: 'stashPop', index: stash.index, hash: stash.hash })
  expect(t.get('a.txt').toString()).toBe('a changed\n')
  expect(t.get('new.txt').toString()).toBe('new\n')
  await expect(t.run({ op: 'stashPush', untracked: false, files: ['gone.txt'] })).rejects.toThrow('已变化')
})

test('a stash of chosen files holds no other staged file', async () => {
  t.put('a.txt', 'a changed\n')
  t.put('b.txt', 'b staged\n')
  t.put('added.txt', 'added\n')
  t.cli('add', 'b.txt', 'added.txt')
  await t.run({ op: 'stashPush', untracked: false, files: ['a.txt'] })
  expect(t.cli('stash', 'show', '--name-only')).toBe('a.txt')
  expect(t.cli('diff', '--cached', '--name-only').split('\n')).toEqual(['added.txt', 'b.txt'])
  // The other file moves on; bringing the stash back does not touch it.
  t.put('b.txt', 'b later\n')
  t.commit('later')
  const [stash] = (await t.run({ op: 'status' })).stashes
  await t.run({ op: 'stashPop', index: stash.index, hash: stash.hash })
  expect(await changes()).toEqual(['a.txt'])
})

test('a failed stash leaves the index as it was', async () => {
  t.cli('mv', 'a.txt', 'moved.txt')
  t.put('b.txt', 'b staged\n')
  t.cli('add', 'b.txt')
  const before = t.cli('status', '--porcelain')
  // Git cannot write the stash: a folder is where its ref belongs.
  t.put('.git/refs/stash/blocked', 'x')
  await expect(t.run({ op: 'stashPush', untracked: false, files: ['moved.txt'] })).rejects.toThrow()
  expect(t.cli('status', '--porcelain')).toBe(before)
})

test('a renamed file is stashed with the name it left', async () => {
  t.cli('mv', 'a.txt', 'moved.txt')
  t.put('b.txt', 'b2\n')
  await t.run({ op: 'stashPush', untracked: false, files: ['moved.txt'] })
  expect(await changes()).toEqual(['b.txt'])
  expect(t.get('a.txt').toString()).toBe('a\n')
})
