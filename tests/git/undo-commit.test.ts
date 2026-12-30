// The first commit and a merge commit can be undone like any other; their changes stay staged.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, status, commit } from '../helpers/git'

const head = () => cli(repo, 'rev-parse', 'HEAD')

test('undoing the first commit leaves a branch with no commit and its files staged; the log brings it back', async () => {
  await commit('one')
  const first = head()
  await run({ op: 'undoCommit', hash: first })
  const now = await status()
  expect(now.head).toBe('(initial)')
  expect(now.branch).toBe('main')
  expect(now.changes).toMatchObject([{ path: 'file', x: 'A' }])
  const [entry] = await run({ op: 'undoLog' })
  await run({ op: 'undo', id: entry!.id })
  expect(head()).toBe(first)
})

test('undoing a merge goes back to the first parent with what it brought in staged', async () => {
  await commit('one')
  cli(repo, 'switch', '-qc', 'side')
  writeFileSync(join(repo, 'side.txt'), 's')
  cli(repo, 'add', '.')
  cli(repo, 'commit', '-qm', 'side')
  cli(repo, 'switch', '-q', 'main')
  await commit('two')
  const before = head()
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  await run({ op: 'undoCommit', hash: head() })
  expect(head()).toBe(before)
  expect((await status()).changes).toMatchObject([{ path: 'side.txt', x: 'A' }])
})
