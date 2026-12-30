import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, other, cli, run, commit } from '../helpers/branches'


test('pull: fast-forward only refuses diverged history; merge and rebase bring it in', async () => {
  commit(other, 'b.txt', 'remote')
  cli(other, 'push', '-q')
  commit(repo, 'c.txt', 'local')
  await expect(run({ op: 'pull', remote: 'origin' })).rejects.toThrow()
  await run({ op: 'pull', remote: 'origin', mode: 'rebase' })
  expect(cli(repo, 'log', '--format=%s', '-3')).toBe('c.txt local\nb.txt remote\na.txt one')
  expect(cli(repo, 'rev-list', '--merges', '--count', 'HEAD')).toBe('0')
  commit(other, 'd.txt', 'remote2')
  cli(other, 'push', '-q')
  commit(repo, 'e.txt', 'local2')
  await run({ op: 'pull', remote: 'origin', mode: 'merge' })
  expect(cli(repo, 'rev-list', '--merges', '--count', 'HEAD')).toBe('1')
})

test('a rebase that stops on a conflict shows as a rebase and can be continued or aborted', async () => {
  commit(other, 'a.txt', 'theirs')
  cli(other, 'push', '-q')
  commit(repo, 'a.txt', 'mine')
  const before = cli(repo, 'rev-parse', 'HEAD')
  await expect(run({ op: 'pull', remote: 'origin', mode: 'rebase' })).rejects.toThrow()
  let s = await run({ op: 'status' })
  expect(s.operation).toBe('rebase')
  await expect(run({ op: 'continue' })).rejects.toThrow(/冲突/)
  // A pull is refused while the rebase waits.
  await expect(run({ op: 'pull', remote: 'origin' })).rejects.toThrow()
  await run({ op: 'abort' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(before)
  await expect(run({ op: 'pull', remote: 'origin', mode: 'rebase' })).rejects.toThrow()
  writeFileSync(join(repo, 'a.txt'), 'resolved')
  await run({ op: 'stage', files: ['a.txt'] })
  await run({ op: 'continue' })
  s = await run({ op: 'status' })
  expect(s.operation).toBe('')
  expect(cli(repo, 'log', '--format=%s', '-2')).toBe('a.txt mine\na.txt theirs')
})

test('a pull rebases commits that another remote branch has', async () => {
  commit(repo, 'c.txt', 'local')
  cli(repo, 'push', '-q', 'origin', 'main:backup')
  cli(repo, 'fetch', '-q')
  commit(other, 'b.txt', 'remote')
  cli(other, 'push', '-q')
  await run({ op: 'pull', remote: 'origin', mode: 'rebase' })
  expect(cli(repo, 'log', '--format=%s', '-2').split('\n')).toEqual(['c.txt local', 'b.txt remote'])
})
