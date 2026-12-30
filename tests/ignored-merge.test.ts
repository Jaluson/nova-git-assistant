import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { coversBranch } from '../src/renderer/src/git/ignoredMerge'
import type { Status } from '../src/shared/ipc'
import { tempRepo } from './repo'

// What the ignore marks read: the state of each marked commit, and the commits only the marked branches have.
vi.setConfig({ testTimeout: 60_000 })
let r: ReturnType<typeof tempRepo>
beforeEach(() => {
  r = tempRepo('nova-ignored-')
  r.cli('checkout', '-qb', 'main')
  r.commit('base', { 'a.txt': 'a' })
})
afterEach(() => r.done())

const on = (branch: string, message: string) => {
  r.cli('checkout', '-qb', branch)
  const hash = r.commit(message, { [message + '.txt']: message })
  r.cli('checkout', '-q', 'main')
  return hash
}

test('a marked commit is waiting, merged, or on no branch; one that is not there is not answered', async () => {
  const merged = r.cli('rev-parse', 'HEAD')
  const waiting = on('side', 'waiting')
  const lost = on('gone', 'lost')
  r.cli('branch', '-qD', 'gone')
  const none = '0'.repeat(40)
  const tree = r.cli('rev-parse', 'HEAD^{tree}')
  const answered = await r.run({ op: 'markedCommits', hashes: [merged, waiting, lost, none, tree] })
  expect(answered.map((c) => [c.hash, c.state])).toEqual([
    [merged, 'merged'],
    [waiting, 'waiting'],
    [lost, 'lost'],
  ])
  expect(answered[1]).toMatchObject({ subject: 'waiting', author: 'T' })
  expect(await r.run({ op: 'markedCommits', hashes: [] })).toEqual([])
  expect(await r.run({ op: 'markedCommits', hashes: [none] })).toEqual([])
})

test('a marked branch covers the commits only it has', async () => {
  r.cli('checkout', '-qb', 'feature')
  const shared = r.commit('shared', { 'shared.txt': 's' })
  r.cli('checkout', '-qb', 'spike')
  const own = r.commit('own', { 'own.txt': 'o' })
  r.cli('checkout', '-q', 'main')
  const only = (branches: string[]) => r.run({ op: 'branchOnlyCommits', branches })
  expect(await only(['spike'])).toEqual([own])
  // Unmarked spike still has what feature has, so feature alone covers nothing.
  expect(await only(['feature'])).toEqual([])
  expect((await only(['feature', 'spike'])).sort()).toEqual([own, shared].sort())
  expect(await only(['no-such-branch'])).toEqual([])
  expect(await only([])).toEqual([])
})

test('a branch and its upstream of the same name count as one', async () => {
  const hub = r.base + '/hub.git'
  r.cli('init', '-q', '--bare', hub)
  r.cli('remote', 'add', 'origin', hub)
  r.cli('push', '-q', 'origin', 'main')
  const tip = on('topic', 'topic')
  r.cli('push', '-q', '-u', 'origin', 'topic')
  expect(await r.run({ op: 'branchOnlyCommits', branches: ['topic'] })).toEqual([tip])
  expect(await r.run({ op: 'branchOnlyCommits', branches: ['origin/topic'] })).toEqual([tip])
})

test('merging the other side of a marked branch is merging it, but a branch started from origin/main is not main', () => {
  const list = [
    { name: 'topic', remote: false, upstream: 'origin/topic' },
    { name: 'origin/topic', remote: true, upstream: '' },
    { name: 'feature', remote: false, upstream: 'origin/main' },
    { name: 'origin/main', remote: true, upstream: '' },
  ] as Status['branches']
  expect(coversBranch(new Set(['topic']), list, 'origin/topic')).toBe(true)
  expect(coversBranch(new Set(['origin/topic']), list, 'topic')).toBe(true)
  expect(coversBranch(new Set(['feature']), list, 'origin/main')).toBe(false)
  expect(coversBranch(new Set(['origin/main']), list, 'feature')).toBe(false)
  expect(coversBranch(new Set(['feature']), list, 'topic')).toBe(false)
})
