import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { limits } from '../../src/main/git/records'
import { t, log } from '../helpers/trash'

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
