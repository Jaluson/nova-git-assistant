import { expect, test } from 'vitest'
import { Tasks } from '../src/main/guard'
import type { TaskInfo } from '../src/shared/ipc'

/** A task that runs until the test resolves it or it is cancelled. */
function controllable() {
  let finish!: () => void
  const done = new Promise<void>((resolve) => (finish = resolve))
  const fn = (signal: AbortSignal) =>
    new Promise<string>((resolve, reject) => {
      signal.onabort = () => reject(new Error('操作已取消'))
      void done.then(() => resolve('ok'))
    })
  return { fn, finish }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('different repositories write side by side; one repository never runs two writes', async () => {
  const tasks = new Tasks()
  const a = controllable()
  const b = controllable()
  const first = tasks.run('a', true, a.fn, { op: 'commit' })
  const second = tasks.run('b', true, b.fn, { op: 'commit' })
  await expect(tasks.run('a', true, async () => 1, { op: 'stage' })).rejects.toThrow('已有写操作')
  // Reads are never held back by a write.
  expect(await tasks.run('a', false, async () => 'read')).toBe('read')
  expect(tasks.list().map((t) => [t.repo, t.state])).toEqual([
    ['a', 'running'],
    ['b', 'running'],
  ])
  a.finish()
  b.finish()
  expect(await Promise.all([first, second])).toEqual(['ok', 'ok'])
  expect(tasks.list()).toEqual([])
  expect(tasks.writing).toBe(false)
})

test('network tasks queue beyond the limit, start in order and can be cancelled while waiting', async () => {
  const tasks = new Tasks(2)
  const seen: TaskInfo[][] = []
  tasks.subscribe((list) => seen.push(list))
  const jobs = ['a', 'b', 'c', 'd'].map((id) => {
    const c = controllable()
    return { ...c, result: tasks.run(id, true, c.fn, { op: 'fetch', network: true }) }
  })
  await tick()
  expect(tasks.list().map((t) => t.state)).toEqual(['running', 'running', 'queued', 'queued'])
  const queuedD = tasks.list()[3]
  expect(tasks.cancelTask(queuedD.id)).toBe(true)
  await expect(jobs[3].result).rejects.toThrow('操作已取消')
  expect(tasks.list().map((t) => t.repo)).toEqual(['a', 'b', 'c'])
  jobs[0].finish()
  await jobs[0].result
  await tick()
  expect(tasks.list().map((t) => [t.repo, t.state])).toEqual([
    ['b', 'running'],
    ['c', 'running'],
  ])
  jobs[1].finish()
  jobs[2].finish()
  await Promise.all([jobs[1].result, jobs[2].result])
  expect(tasks.list()).toEqual([])
  expect(tasks.cancelTask(queuedD.id)).toBe(false)
  // Every change was announced, ending with the empty list.
  expect(seen.at(-1)).toEqual([])
  expect(seen.length).toBeGreaterThan(6)
})

test('cancelling a repository cancels its running and queued tasks only', async () => {
  const tasks = new Tasks(1)
  const a = controllable()
  const b = controllable()
  const ra = tasks.run('a', true, a.fn, { op: 'push', network: true })
  const rb = tasks.run('b', true, b.fn, { op: 'push', network: true })
  await tick()
  tasks.cancel('b')
  await expect(rb).rejects.toThrow('操作已取消')
  a.finish()
  expect(await ra).toBe('ok')
})

test('worktrees of one repository share a write lock: the second write waits its turn and can be cancelled', async () => {
  const tasks = new Tasks()
  const a = controllable()
  const b = controllable()
  const order: string[] = []
  const first = tasks.run('main', true, a.fn, { op: 'commit' }, '/repo/.git').then((r) => (order.push('main'), r))
  const second = tasks.run('linked', true, b.fn, { op: 'commit' }, '/repo/.git').then((r) => (order.push('linked'), r))
  const third = tasks.run('linked2', true, async () => 'never', { op: 'fetch' }, '/repo/.git')
  // Another repository is not held back.
  expect(await tasks.run('other', true, async () => 'free', { op: 'commit' }, '/other/.git')).toBe('free')
  await tick()
  expect(tasks.list().map((t) => [t.repo, t.state])).toEqual([
    ['main', 'running'],
    ['linked', 'queued'],
    ['linked2', 'queued'],
  ])
  tasks.cancel('linked2')
  await expect(third).rejects.toThrow('操作已取消')
  // The same repository still refuses a second write at once.
  await expect(tasks.run('linked', true, async () => 1, { op: 'stage' }, '/repo/.git')).rejects.toThrow('已有写操作')
  b.finish()
  await tick()
  expect(order).toEqual([])
  a.finish()
  expect(await Promise.all([first, second])).toEqual(['ok', 'ok'])
  expect(order).toEqual(['main', 'linked'])
  expect(tasks.list()).toEqual([])
})

test('a task that may ask first is preparing until it says it is working', async () => {
  const tasks = new Tasks()
  const seen: string[] = []
  tasks.subscribe((list) => seen.push(list.map((t) => t.state).join()))
  await tasks.run(
    'a',
    true,
    async (_, working) => {
      expect(tasks.list()[0].state).toBe('preparing')
      working(true)
      working(true)
      working(false)
      working(true)
    },
    { op: 'push', network: true, asks: true },
  )
  // With a network slot free it is never reported queued: checking, the work, a second question, the work, gone.
  expect(seen).toEqual(['preparing', 'running', 'preparing', 'running', ''])
})
