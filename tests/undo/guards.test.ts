import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, head, commit, commitVia, log } from '../helpers/undo'

test('an entry is refused when something changed after it', async () => {
  await commitVia('b.txt', 'two')
  const firstEntry = (await log())[0]
  await commitVia('c.txt', 'three')
  const entries = await log()
  expect(entries[0].undoable).toBe(true)
  const stale = entries.find((e) => e.id === firstEntry.id)!
  expect(stale.undoable).toBe(false)
  expect(stale.reason).toContain('之后又有改动')
  const tip = head()
  await expect(run({ op: 'undo', id: firstEntry.id })).rejects.toThrow('之后又有改动')
  expect(head()).toBe(tip)
})

test('pushed commits can be undone; the remote keeps them until a force push', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  cli(repo, 'push', '-q', 'origin', 'main')
  const entry = (await log())[0]
  expect(entry).toMatchObject({ op: 'commit', undoable: true })
  const tip = head()
  await run({ op: 'undo', id: entry.id })
  expect(head()).toBe(first)
  expect(cli(repo, 'rev-parse', 'origin/main')).toBe(tip)
})

test('files that would have to change must be clean', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  const second = head()
  writeFileSync(join(repo, 'a.txt'), 'local edit')
  const entry = (await log())[0]
  expect(entry.undoable).toBe(false)
  expect(entry.reason).toContain('未提交')
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow('未提交')
  expect(head()).toBe(second)
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('local edit')
  cli(repo, 'checkout', '-q', '--', 'a.txt')
  await run({ op: 'undo', id: entry.id })
  expect(head()).toBe(first)
})

test('an operation in progress blocks undoing', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit('a.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  commit('a.txt', 'main')
  await commitVia('z.txt', 'z')
  await run({ op: 'merge', name: 'topic' }).catch(() => undefined)
  const entries = await log()
  expect(entries.every((e) => !e.undoable)).toBe(true)
  expect(entries[0].reason).toContain('进行中')
})
