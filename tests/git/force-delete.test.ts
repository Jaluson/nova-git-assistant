// A branch with work that is nowhere else is named as unmerged and can be deleted by force.
import { expect, test } from 'vitest'
import { repo, cli, run, git, commit } from '../helpers/git'

const branches = () => cli(repo, 'branch', '--format=%(refname:short)').split('\n')

test('unmerged branches are told apart and only force deletes them', async () => {
  await commit('one')
  cli(repo, 'branch', 'merged')
  cli(repo, 'switch', '-qc', 'open')
  await commit('not merged')
  cli(repo, 'switch', '-q', 'main')
  expect(await git.unmerged(repo, ['merged', 'open'])).toEqual([{ name: 'open', commits: [expect.stringContaining('not merged')] }])
  await expect(run({ op: 'delete', name: 'open' })).rejects.toThrow()
  await run({ op: 'delete', name: 'open', force: true })
  expect(branches().sort()).toEqual(['main', 'merged'])
  // The operation log brings it back.
  const [entry] = await run({ op: 'undoLog' })
  await run({ op: 'undo', id: entry!.id })
  expect(branches().sort()).toEqual(['main', 'merged', 'open'])
  await run({ op: 'deleteBranches', names: ['merged', 'open'], force: true })
  expect(branches()).toEqual(['main'])
})
