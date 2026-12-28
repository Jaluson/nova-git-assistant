import { expect, test } from 'vitest'
import type { Status } from '../src/shared/ipc'
import { syncPlan } from '../src/renderer/src/app/syncPlan'

/** A branch in step with origin/main; each test changes what it is about. */
const status = (patch: Partial<Status> = {}) =>
  ({
    branch: 'main',
    head: 'a'.repeat(40),
    detached: false,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    remotes: [{ name: 'origin', url: 'x' }],
    ...patch,
  }) as Status
const two = [{ name: 'origin', url: 'x' }, { name: 'origin/fork', url: 'y' }] as Status['remotes']

test('in step with the upstream: fetch', () => {
  expect(syncPlan(status())).toMatchObject({ op: 'fetch', count: 0, remote: 'origin' })
})
test('behind: pull, ahead: push, each with its count', () => {
  expect(syncPlan(status({ behind: 3 }))).toMatchObject({ op: 'pull', count: 3, diverged: false })
  expect(syncPlan(status({ ahead: 2 }))).toMatchObject({ op: 'push', count: 2, diverged: false })
})
test('diverged: pull comes first, and it is said', () => {
  expect(syncPlan(status({ ahead: 2, behind: 3 }))).toMatchObject({ op: 'pull', count: 3, diverged: true })
})
test('a branch without upstream is pushed; a detached or empty one only fetches', () => {
  expect(syncPlan(status({ upstream: '' }))).toMatchObject({ op: 'push', count: 0, remote: 'origin' })
  expect(syncPlan(status({ upstream: '', detached: true, branch: '' }))).toMatchObject({ op: 'fetch' })
  expect(syncPlan(status({ upstream: '', head: '' }))).toMatchObject({ op: 'fetch' })
})
test('several remotes: the upstream decides, and without one the user does', () => {
  expect(syncPlan(status({ remotes: two })).remote).toBe('origin')
  expect(syncPlan(status({ remotes: two, upstream: 'origin/fork/main' })).remote).toBe('origin/fork')
  expect(syncPlan(status({ remotes: two, upstream: '' })).remote).toBeUndefined()
})
