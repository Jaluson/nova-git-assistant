import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import '../../src/main/git/undo'
import { repo, cli, run, head, commitVia, log } from '../helpers/undo'

test('a commit is recorded, undone and redone', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  const second = head()
  const [entry] = await log()
  expect(entry).toMatchObject({ op: 'commit', undoable: true, refs: [{ name: 'main', before: first, after: second }] })
  expect(entry.id).toMatch(/^\d{1,20}$/)
  expect(await run({ op: 'undo', id: entry.id })).toContain('已撤销')
  expect(head()).toBe(first)
  expect(existsSync(join(repo, 'b.txt'))).toBe(false)
  // The undo is itself an entry, and undoing that redoes the commit.
  const [redo, ...rest] = await log()
  expect(redo).toMatchObject({ op: 'undo', undoable: true })
  expect(rest[0]).toMatchObject({ op: 'commit', undoable: false })
  await run({ op: 'undo', id: redo.id })
  expect(head()).toBe(second)
  expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('two')
})

test('several steps go back and forth', async () => {
  const start = head()
  const tips = [start]
  for (const n of ['b', 'c', 'd']) {
    await commitVia(`${n}.txt`, n)
    tips.push(head())
  }
  const commits = (await log()).filter((e) => e.op === 'commit')
  expect(commits).toHaveLength(3)
  // Newest first: undo d, then c, then b.
  for (const e of commits) await run({ op: 'undo', id: e.id })
  expect(head()).toBe(start)
  const undos = (await log()).filter((e) => e.op === 'undo' && e.undoable)
  expect(undos.length).toBeGreaterThanOrEqual(1)
  // Redo in the order the undos were made, newest undo first.
  for (const e of (await log()).filter((x) => x.op === 'undo').slice(0, 3)) await run({ op: 'undo', id: e.id })
  expect(head()).toBe(tips[3])
  expect(readFileSync(join(repo, 'd.txt'), 'utf8')).toBe('d')
})

test('an amend that keeps the files is undone without touching the working tree', async () => {
  // Only a commit no remote has can be amended.
  await commitVia('b.txt', 'two')
  const before = head()
  await run({ op: 'commit', message: 'a better title', amend: true })
  const after = head()
  expect(after).not.toBe(before)
  // Untracked and unrelated edits stay out of the way: same tree, so only the branch moves.
  writeFileSync(join(repo, 'a.txt'), 'edited')
  writeFileSync(join(repo, 'new.txt'), 'x')
  const [entry] = await log()
  expect(entry).toMatchObject({ op: 'commit', undoable: true })
  await run({ op: 'undo', id: entry.id })
  expect(head()).toBe(before)
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('edited')
})

test('resetTo is recorded; undoing it needs clean tracked files', async () => {
  await commitVia('b.txt', 'two')
  const second = head()
  await run({ op: 'resetTo', hash: cli(repo, 'rev-parse', 'HEAD^'), mode: 'soft' })
  const [entry] = await log()
  expect(entry.op).toBe('resetTo')
  // The soft reset left b.txt staged, so putting the commit back would have to change tracked files.
  expect(entry).toMatchObject({ undoable: false })
  expect(entry.reason).toContain('未提交')
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow('未提交')
  await run({ op: 'stashPush', untracked: false })
  const reset = (await log()).find((e) => e.op === 'resetTo')!
  expect(reset.undoable).toBe(true)
  await run({ op: 'undo', id: reset.id })
  expect(head()).toBe(second)
})
