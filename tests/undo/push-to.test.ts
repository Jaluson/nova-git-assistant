import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { base, repo, hub, cli, run, head, commit } from '../helpers/undo'

test('pushTo sends a branch only up to one commit, fast-forward only', async () => {
  commit('b.txt', 'two')
  const second = head()
  commit('c.txt', 'three')
  const third = head()
  await run({ op: 'pushTo', remote: 'origin', hash: second, branch: 'main' })
  expect(cli(hub, 'rev-parse', 'main')).toBe(second)
  // A new branch on the remote is fine too.
  await run({ op: 'pushTo', remote: 'origin', hash: third, branch: 'side' })
  expect(cli(hub, 'rev-parse', 'side')).toBe(third)
  await run({ op: 'pushTo', remote: 'origin', hash: third, branch: 'main' })
  expect(cli(hub, 'rev-parse', 'main')).toBe(third)
  // Going back is not a fast-forward, and nothing changes on the remote.
  await expect(run({ op: 'pushTo', remote: 'origin', hash: second, branch: 'main' })).rejects.toThrow('不是快进')
  expect(cli(hub, 'rev-parse', 'main')).toBe(third)
})

test('pushTo refuses a diverged history, bad names and unknown remotes or commits', async () => {
  const other = join(base, 'other')
  cli(base, 'clone', '-q', hub, other)
  commit('b.txt', 'mine')
  const mine = head()
  writeFileSync(join(other, 'x.txt'), 'theirs')
  cli(other, 'add', '--', 'x.txt')
  cli(other, 'commit', '-qm', 'theirs')
  cli(other, 'push', '-q', 'origin', 'main')
  cli(repo, 'fetch', '-q', 'origin')
  await expect(run({ op: 'pushTo', remote: 'origin', hash: mine, branch: 'main' })).rejects.toThrow('不是快进')
  await expect(run({ op: 'pushTo', remote: 'nowhere', hash: mine, branch: 'main' })).rejects.toThrow('远程不存在')
  await expect(run({ op: 'pushTo', remote: 'origin', hash: 'f'.repeat(40), branch: 'main' })).rejects.toThrow('找不到该提交')
  await expect(run({ op: 'pushTo', remote: 'origin', hash: mine, branch: '-x' })).rejects.toThrow()
  expect(cli(hub, 'rev-parse', 'main')).not.toBe(mine)
})
