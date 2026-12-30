import { join } from 'node:path'
import { expect, test } from 'vitest'
import { base, repo, cli, run, status, commit } from '../helpers/git'

test('create, list, push and delete tags', async () => {
  await commit('one')
  const head = (await status()).head!
  await run({ op: 'tagCreate', name: 'v1', hash: head })
  await run({ op: 'tagCreate', name: 'v1.1', hash: head, message: 'release notes' })
  await expect(run({ op: 'tagCreate', name: 'v1', hash: head })).rejects.toThrow(/已存在/)
  await expect(run({ op: 'tagCreate', name: '-f', hash: head })).rejects.toThrow()
  const tags = (await status()).tags
  // A lightweight tag names the commit itself and has no message; an annotated one names its tag object, with its subject.
  expect(tags).toContainEqual({ name: 'v1', hash: head, object: head })
  expect(tags).toContainEqual({ name: 'v1.1', hash: head, object: cli(repo, 'rev-parse', 'v1.1'), message: 'release notes' })
  expect(cli(repo, 'cat-file', '-t', 'v1.1')).toBe('tag')
  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  await run({ op: 'pushTag', remote: 'origin', name: 'v1.1' })
  expect(cli(url, 'tag', '-l')).toBe('v1.1')
  await run({ op: 'tagDelete', name: 'v1' })
  await expect(run({ op: 'tagDelete', name: 'v1' })).rejects.toThrow(/不存在/)
  expect((await status()).tags.map((t) => t.name)).toEqual(['v1.1'])
}, 30000)

test('reads the tags of a commit, asks a remote about them, and deletes one only where it was read', async () => {
  await commit('one')
  const first = (await status()).head!
  await run({ op: 'tagCreate', name: 'light', hash: first })
  await run({ op: 'tagCreate', name: 'note', hash: first, message: 'release notes\n\nsecond paragraph' })
  await commit('two')
  const head = (await status()).head!
  await run({ op: 'tagCreate', name: 'later', hash: head })
  const info = await run({ op: 'tagInfo', hash: first })
  expect(info.map((t) => t.name).sort()).toEqual(['light', 'note'])
  const note = info.find((t) => t.name === 'note')!
  expect(note).toMatchObject({ annotated: true, message: 'release notes\n\nsecond paragraph', tagger: 'Tester' })
  expect(note.date).toMatch(/^\d{4}-/)
  expect(note.object).toBe(cli(repo, 'rev-parse', 'note'))
  expect(info.find((t) => t.name === 'light')).toMatchObject({ annotated: false, message: '', tagger: '', date: '' })
  expect((await run({ op: 'tagInfo', hash: head })).map((t) => t.name)).toEqual(['later'])

  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  await expect(run({ op: 'remoteTags', remote: 'nowhere', names: ['note'] })).rejects.toThrow(/远程不存在/)
  expect(await run({ op: 'remoteTags', remote: 'origin', names: ['note', 'light'] })).toEqual([])
  await run({ op: 'pushTag', remote: 'origin', name: 'note' })
  // The annotated tag is found by its tag object, as `tagInfo` names it, not by the commit it points at.
  expect(await run({ op: 'remoteTags', remote: 'origin', names: ['note', 'light'] })).toEqual([
    { name: 'note', object: note.object },
  ])

  await expect(run({ op: 'tagDeleteRemote', remote: 'origin', name: 'light' })).rejects.toThrow(/远程没有这个标签/)
  await run({ op: 'tagDeleteRemote', remote: 'origin', name: 'note' })
  expect(cli(url, 'tag', '-l')).toBe('')
  // The local tag stays.
  expect((await status()).tags.map((t) => t.name)).toContain('note')
}, 30000)

test('a tag cannot take the name of a local branch, which would make the name ambiguous', async () => {
  await commit('one')
  const head = (await status()).head!
  await run({ op: 'create', name: 'release' })
  await expect(run({ op: 'tagCreate', name: 'release', hash: head })).rejects.toThrow(/已有同名分支/)
  expect((await status()).tags).toEqual([])
  // The same for a name that is a remote-tracking branch.
  const url = join(base, 'remote.git')
  cli(base, 'init', '--bare', url)
  await run({ op: 'addRemote', name: 'origin', url })
  cli(repo, 'push', '-q', 'origin', 'main')
  cli(repo, 'fetch', '-q', 'origin')
  await expect(run({ op: 'tagCreate', name: 'origin/main', hash: head })).rejects.toThrow(/已有同名分支/)
  // A name that merely starts with a branch name is a different ref.
  await run({ op: 'tagCreate', name: 'release-1', hash: head })
  expect((await status()).tags.map((t) => t.name)).toEqual(['release-1'])
}, 30000)
