import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, status, commit } from '../helpers/git'

test('amend, undo a commit and guards', async () => {
  await expect(run({ op: 'commit', message: 'x', amend: true })).rejects.toThrow(/可修改/)
  await commit('one')
  const first = (await status()).head!
  await run({ op: 'commit', message: 'one, reworded', amend: true })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('one, reworded')
  expect(cli(repo, 'rev-list', '--count', 'HEAD')).toBe('1')
  await commit('two')
  const second = (await status()).head!
  await expect(run({ op: 'undoCommit', hash: first })).rejects.toThrow(/已变化/)
  await run({ op: 'undoCommit', hash: second })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('one, reworded')
  expect((await status()).changes).toContainEqual({ path: 'file', x: 'M', y: '.', conflict: false })
}, 30000)

test('stash push, apply, pop and drop with stale protection', async () => {
  await commit('base')
  await expect(run({ op: 'stashPush', untracked: false })).rejects.toThrow(/没有/)
  writeFileSync(join(repo, 'new.txt'), 'untracked')
  await expect(run({ op: 'stashPush', untracked: false })).rejects.toThrow(/没有/)
  writeFileSync(join(repo, 'file'), 'changed')
  await run({ op: 'stashPush', untracked: true, message: '  half done  ' })
  let s = await status()
  expect(s.changes).toEqual([])
  expect(s.stashes).toHaveLength(1)
  expect(s.stashes[0]).toMatchObject({ index: 0, message: expect.stringContaining('half done') })
  const [entry] = s.stashes
  await run({ op: 'stashApply', index: 0, hash: entry.hash })
  expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('changed')
  expect((await status()).stashes).toHaveLength(1)
  cli(repo, 'stash', '-u')
  s = await status()
  expect(s.stashes).toHaveLength(2)
  await expect(run({ op: 'stashDrop', index: 0, hash: entry.hash })).rejects.toThrow(/已变化/)
  await run({ op: 'stashDrop', index: 1, hash: entry.hash })
  await run({ op: 'stashPop', index: 0, hash: s.stashes[0].hash })
  s = await status()
  expect(s.stashes).toEqual([])
  expect(readFileSync(join(repo, 'new.txt'), 'utf8')).toBe('untracked')
}, 30000)
