// A commit the remote has can still be amended, undone or reset away; a force push then brings the remote in line.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { base, repo, cli, run, commit } from '../helpers/git'

let hub: string
const local = () => cli(repo, 'rev-parse', 'HEAD')
const remote = () => cli(hub, 'rev-parse', 'main')
const forcePush = () => run({ op: 'pushBranch', name: 'main', remote: 'origin', force: true })

beforeEach(async () => {
  hub = join(base, 'hub.git')
  cli(base, 'init', '-q', '--bare', hub)
  await commit('one')
  await commit('two')
  await run({ op: 'addRemote', name: 'origin', url: hub })
  await run({ op: 'push', remote: 'origin' })
})

test('amending a pushed commit, then pushing it by force', async () => {
  writeFileSync(join(repo, 'file'), 'fixed')
  await run({ op: 'stage', files: ['file'] })
  await run({ op: 'commit', message: 'two, amended', amend: true })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('two, amended')
  await expect(run({ op: 'pushBranch', name: 'main', remote: 'origin' })).rejects.toThrow()
  await forcePush()
  expect(remote()).toBe(local())
})

test('undoing a pushed commit leaves the branch behind, and a force push takes the remote back', async () => {
  await run({ op: 'undoCommit', hash: local() })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('one')
  await forcePush()
  expect(remote()).toBe(local())
})
