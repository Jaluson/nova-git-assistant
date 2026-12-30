import { expect, test } from 'vitest'
import { repo, hub, cli, run, commit } from '../helpers/menu-ops'

test('setUpstream and unsetUpstream change what a local branch tracks', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 't.txt', 'topic')
  cli(repo, 'push', '-q', 'origin', 'topic')
  await expect(run({ op: 'setUpstream', name: 'topic', upstream: 'origin/missing' })).rejects.toThrow('远程分支不存在')
  await expect(run({ op: 'setUpstream', name: 'nope', upstream: 'origin/topic' })).rejects.toThrow('本地分支不存在')
  await run({ op: 'setUpstream', name: 'topic', upstream: 'origin/topic' })
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/topic')
  await run({ op: 'setUpstream', name: 'topic', upstream: 'origin/main' })
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/main')
  await run({ op: 'unsetUpstream', name: 'topic' })
  expect(() => cli(repo, 'rev-parse', '--abbrev-ref', 'topic@{upstream}')).toThrow()
  await expect(run({ op: 'unsetUpstream', name: 'topic' })).rejects.toThrow('没有上游')
})

test('a remote can be renamed, but not onto a name that is taken or invalid', async () => {
  cli(repo, 'remote', 'add', 'extra', hub)
  await expect(run({ op: 'renameRemote', name: 'origin', next: 'extra' })).rejects.toThrow()
  await expect(run({ op: 'renameRemote', name: 'origin', next: '-bad' })).rejects.toThrow('无效的分支或远程名称')
  await run({ op: 'renameRemote', name: 'origin', next: 'upstream' })
  expect(cli(repo, 'remote').split('\n').sort()).toEqual(['extra', 'upstream'])
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'main@{upstream}')).toBe('upstream/main')
})
