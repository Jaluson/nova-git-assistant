import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, head, commit, commitVia, log } from '../helpers/undo'

test('switch and create move HEAD, and undoing puts it back', async () => {
  await run({ op: 'create', name: 'feature' })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature')
  const created = (await log())[0]
  expect(created.op).toBe('create')
  expect(created.refs.map((r) => r.name).sort()).toEqual(['HEAD', 'feature'])
  await run({ op: 'undo', id: created.id })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  expect(cli(repo, 'branch', '--list', 'feature')).toBe('')
  // Redo brings the branch and the checkout back.
  await run({ op: 'undo', id: (await log())[0].id })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature')

  await run({ op: 'switch', name: 'main' })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  const switched = (await log())[0]
  expect(switched.op).toBe('switch')
  await run({ op: 'undo', id: switched.id })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature')
})

test('deleted branches come back', async () => {
  cli(repo, 'branch', 'one')
  cli(repo, 'branch', 'two')
  const tip = head()
  await run({ op: 'delete', name: 'one' })
  const deleted = (await log())[0]
  expect(deleted).toMatchObject({ op: 'delete', refs: [{ name: 'one', before: tip, after: '' }] })
  await run({ op: 'undo', id: deleted.id })
  expect(cli(repo, 'rev-parse', 'one')).toBe(tip)

  await run({ op: 'deleteBranches', names: ['one', 'two'] })
  const many = (await log())[0]
  expect(many.refs.map((r) => r.name).sort()).toEqual(['one', 'two'])
  await run({ op: 'undo', id: many.id })
  expect(cli(repo, 'branch', '--list', 'one', 'two').split('\n')).toHaveLength(2)
})

test('a fast-forward merge is undone by moving the branch back, and redone', async () => {
  const start = head()
  cli(repo, 'switch', '-qc', 'topic')
  commit('t.txt', 't')
  const topic = head()
  cli(repo, 'switch', '-q', 'main')
  await run({ op: 'merge', name: 'topic' })
  const merged = (await log())[0]
  expect(merged.op).toBe('merge')
  expect(head()).toBe(topic)
  await run({ op: 'undo', id: merged.id })
  expect(head()).toBe(start)
  expect(cli(repo, 'rev-parse', 'topic')).toBe(topic)
  await run({ op: 'undo', id: (await log())[0].id })
  expect(head()).toBe(topic)
})

test('a detached checkout and a commit made there can be undone', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  await run({ op: 'checkout', hash: first })
  expect(cli(repo, 'branch', '--show-current')).toBe('')
  const checkedOut = (await log())[0]
  expect(checkedOut.op).toBe('checkout')
  await run({ op: 'undo', id: checkedOut.id })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')

  await run({ op: 'checkout', hash: first })
  await commitVia('c.txt', 'three')
  const detachedCommit = (await log())[0]
  expect(detachedCommit.refs.map((r) => r.name)).toEqual(['HEAD'])
  expect(detachedCommit.undoable).toBe(true)
  // Dirty tracked files refuse a detached move.
  writeFileSync(join(repo, 'a.txt'), 'dirty')
  await expect(run({ op: 'undo', id: detachedCommit.id })).rejects.toThrow('未提交')
  cli(repo, 'checkout', '-q', '--', 'a.txt')
  await run({ op: 'undo', id: detachedCommit.id })
  expect(head()).toBe(first)
  expect(cli(repo, 'branch', '--show-current')).toBe('')
})
