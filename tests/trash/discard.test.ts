import { expect, test } from 'vitest'
import { t, log } from '../helpers/trash'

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
