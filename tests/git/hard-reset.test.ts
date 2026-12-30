// A hard reset goes to any commit, keeps what it overwrites in the trash, and can be undone.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, status, commit } from '../helpers/git'

const read = (name: string) => readFileSync(join(repo, name), 'utf8')
const head = () => cli(repo, 'rev-parse', 'HEAD')

test('uncommitted and untracked files in the way are kept before they are overwritten', async () => {
  await commit('one')
  const first = head()
  writeFileSync(join(repo, 'later'), 'committed later')
  cli(repo, 'add', 'later')
  cli(repo, 'commit', '-qm', 'two')
  const second = head()
  await run({ op: 'resetTo', hash: first, mode: 'hard' })
  // Now `later` is untracked and stands where the second commit has a file; `file` has an edit.
  writeFileSync(join(repo, 'later'), 'my own')
  writeFileSync(join(repo, 'file'), 'edited')
  await run({ op: 'resetTo', hash: second, mode: 'hard' })
  expect(head()).toBe(second)
  expect(read('later')).toBe('committed later')
  expect(read('file')).toBe('one')
  expect((await status()).changes).toEqual([])
  const [kept] = await run({ op: 'trashLog' })
  expect(kept!.files.sort()).toEqual(['file', 'later'])
})

test('at the current commit it throws the changes away, and it reaches commits of other branches', async () => {
  await commit('one')
  cli(repo, 'switch', '-qc', 'side')
  await commit('side work')
  const side = head()
  cli(repo, 'switch', '-q', 'main')
  writeFileSync(join(repo, 'file'), 'edited')
  await run({ op: 'resetTo', hash: head(), mode: 'hard' })
  expect(read('file')).toBe('one')
  await run({ op: 'resetTo', hash: side, mode: 'hard' })
  expect(head()).toBe(side)
  expect(read('file')).toBe('side work')
})
