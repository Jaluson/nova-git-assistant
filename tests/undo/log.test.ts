import { join } from 'node:path'
import { expect, test } from 'vitest'
import { limits } from '../../src/main/git/undo'
import { base, repo, hub, cli, run, head, refs, commitVia, log } from '../helpers/undo'

test('old entries are pruned by count and by age', async () => {
  limits.keep = 10
  for (let i = 0; i < 12; i++) await run({ op: 'create', name: `b${i}` })
  expect(refs()).toHaveLength(10)
  expect((await log()).length).toBe(10)

  limits.keep = 500
  const old = `refs/nova/undo/${(Date.now() - 40 * 86_400_000) * 100}`
  cli(repo, 'update-ref', old, head())
  const recent = `refs/nova/undo/${(Date.now() - 2 * 86_400_000) * 100}`
  cli(repo, 'update-ref', recent, head())
  await run({ op: 'create', name: 'fresh' })
  expect(refs()).not.toContain(old)
  expect(refs()).toContain(recent)
})

test('undoClear removes every entry', async () => {
  await commitVia('b.txt', 'two')
  await run({ op: 'create', name: 'x' })
  expect(refs().length).toBeGreaterThan(1)
  await run({ op: 'undoClear' })
  expect(refs()).toEqual([])
  expect(await log()).toEqual([])
})

test('the log never goes to a remote', async () => {
  await commitVia('b.txt', 'two')
  await run({ op: 'create', name: 'x' })
  expect(refs().length).toBeGreaterThan(0)
  cli(repo, 'push', '-q', 'origin', 'main', 'x')
  cli(repo, 'push', '-q', '--all', 'origin')
  expect(refs(hub)).toEqual([])
  const other = join(base, 'other')
  cli(base, 'clone', '-q', hub, other)
  cli(other, 'fetch', '-q', 'origin')
  expect(refs(other)).toEqual([])
})

test('entries parents keep the old commits alive and the tree is empty', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  const [id] = refs()
  expect(cli(repo, 'rev-parse', `${id}^{tree}`)).toBe('4b825dc642cb6eb9a060e54bf8d69288fbee4904')
  expect(cli(repo, 'rev-list', '--parents', '-n', '1', id).split(' ').slice(1)).toEqual([first])
  expect(JSON.parse(cli(repo, 'log', '-1', '--format=%B', id))).toMatchObject({ op: 'commit' })
})
