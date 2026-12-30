import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { sizeLimits } from '../../src/main/git/trash'
import { t, log } from '../helpers/trash'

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
