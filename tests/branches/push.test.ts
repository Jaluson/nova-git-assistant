import { expect, test } from 'vitest'
import { repo, hub, other, cli, run, commit } from '../helpers/branches'


test('any local branch can be pushed; the first push sets its upstream', async () => {
  cli(repo, 'switch', '-qc', 'feature')
  commit(repo, 'f.txt', 'f')
  cli(repo, 'switch', '-q', 'main')
  await run({ op: 'pushBranch', name: 'feature', remote: 'origin' })
  expect(cli(hub, 'rev-parse', 'feature')).toBe(cli(repo, 'rev-parse', 'feature'))
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('origin/feature')
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
})

test('a force push keeps commits that others pushed since the last fetch', async () => {
  cli(repo, 'switch', '-qc', 'feature')
  commit(repo, 'f.txt', 'v1')
  cli(repo, 'push', '-q', '-u', 'origin', 'feature')
  cli(repo, 'commit', '-q', '--amend', '-m', 'rewritten')
  await expect(run({ op: 'pushBranch', name: 'feature', remote: 'origin' })).rejects.toThrow()
  // Someone else pushes to the branch; this repository has not fetched it.
  cli(other, 'fetch', '-q')
  cli(other, 'switch', '-q', 'feature')
  commit(other, 'g.txt', 'theirs')
  cli(other, 'push', '-q')
  const theirs = cli(hub, 'rev-parse', 'feature')
  await expect(run({ op: 'pushBranch', name: 'feature', remote: 'origin', force: true })).rejects.toThrow()
  expect(cli(hub, 'rev-parse', 'feature')).toBe(theirs)
  // Once fetched and still wanted, it goes through.
  cli(repo, 'fetch', '-q')
  await run({ op: 'pushBranch', name: 'feature', remote: 'origin', force: true })
  expect(cli(hub, 'log', '-1', '--format=%s', 'feature')).toBe('rewritten')
})

test('deleting a remote branch is refused if it moved since the last fetch; a pruning fetch marks the local branch gone', async () => {
  cli(repo, 'switch', '-qc', 'old')
  cli(repo, 'push', '-q', '-u', 'origin', 'old')
  cli(repo, 'switch', '-q', 'main')
  cli(other, 'fetch', '-q')
  cli(other, 'switch', '-q', 'old')
  commit(other, 'h.txt', 'late')
  cli(other, 'push', '-q')
  await expect(run({ op: 'deleteRemoteBranch', name: 'origin/old' })).rejects.toThrow()
  cli(repo, 'fetch', '-q')
  await run({ op: 'deleteRemoteBranch', name: 'origin/old' })
  expect(cli(hub, 'branch', '--list', 'old')).toBe('')
  // Deleted from elsewhere: a plain fetch keeps the remote branch, a pruning one removes it.
  cli(repo, 'push', '-q', '-u', 'origin', 'old')
  cli(other, 'push', '-q', 'origin', '--delete', 'old')
  await run({ op: 'fetch', remote: 'origin' })
  let s = await run({ op: 'status' })
  expect(s.branches.find((b) => b.name === 'old' && !b.remote)?.gone).toBeUndefined()
  await run({ op: 'fetch', remote: 'origin', prune: true })
  s = await run({ op: 'status' })
  expect(s.branches.some((b) => b.remote && b.name === 'origin/old')).toBe(false)
  expect(s.branches.find((b) => b.name === 'old' && !b.remote)?.gone).toBe(true)
})
