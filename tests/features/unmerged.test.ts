import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, commitFile } from '../helpers/features'


test('lists what HEAD lacks from every branch, without merges and without changes it already has', async () => {
  await commitFile('f', 'base\n', 'base')
  expect((await run({ op: 'unmergedCommits' })).commits).toEqual([])
  cli('switch', '-c', 'one')
  await commitFile('a', 'a\n', 'picked already')
  await commitFile('b', 'b\n', 'only on one')
  cli('switch', '-c', 'two', 'main')
  await commitFile('c', 'c\n', 'only on two')
  cli('switch', '-c', 'side', 'main')
  await commitFile('s', 's\n', 'merged into two')
  cli('switch', 'two')
  cli('merge', '--no-edit', 'side')
  cli('switch', 'main')
  cli('update-ref', 'refs/remotes/origin/one', 'one')
  cli('cherry-pick', 'one~1')
  const subjects = async (hidden?: string[]) =>
    (await run({ op: 'unmergedCommits', hidden })).commits.map((c) => c.subject).sort()
  expect(await subjects()).toEqual(['merged into two', 'only on one', 'only on two'])
  // A branch is hidden by its name in the branch list; its commits stay while another branch has them.
  expect(await subjects(['one'])).toEqual(['merged into two', 'only on one', 'only on two'])
  expect(await subjects(['one', 'origin/one'])).toEqual(['merged into two', 'only on two'])
  // With HEAD on a commit of its own (detached), what is missing is measured from there.
  cli('switch', '--detach', 'two')
  expect(await subjects()).toEqual(['only on one', 'picked already', 'picked already'])
})

test('lists a remote-tracking branch alone, and merges from it', async () => {
  await commitFile('f', 'base\n', 'base')
  cli('switch', '-c', 'feature')
  await commitFile('r', 'r\n', 'remote work')
  const tip = cli('rev-parse', 'HEAD')
  cli('switch', 'main')
  cli('branch', '-D', 'feature')
  cli('update-ref', 'refs/remotes/origin/feature', tip)
  const listed = await run({ op: 'mergeCandidates', name: 'origin/feature' })
  expect(listed.commits.map((c) => c.subject)).toEqual(['remote work'])
  const hashes = listed.commits.map((c) => c.hash)
  await run({ op: 'merge', name: 'origin/feature', pick: { shown: hashes, ticked: hashes } })
  expect(readFileSync(join(repo, 'r'), 'utf8')).toBe('r\n')
})

test('a branch with more than 300 new commits lists the first 300 and can only be merged whole', async () => {
  await commitFile('f', 'base\n', 'base')
  // Built in one go with fast-import: 301 commits on top of main, each adding its own file.
  const script: string[] = []
  for (let i = 0; i < 301; i++) {
    const msg = `c${i}`
    script.push(
      'commit refs/heads/many',
      `committer T <t@example.invalid> ${1700000000 + i} +0000`,
      `data ${msg.length}`,
      msg,
      ...(i === 0 ? ['from refs/heads/main'] : []),
      `M 100644 inline f${i}.txt`,
      'data 2',
      'x\n',
    )
  }
  execFileSync('git', ['fast-import', '--quiet'], { cwd: repo, input: script.join('\n') + '\n' })
  const listed = await run({ op: 'mergeCandidates', name: 'many' })
  expect(listed.more).toBe(true)
  expect(listed.commits).toHaveLength(300)
  const hashes = listed.commits.map((c) => c.hash)
  await expect(run({ op: 'merge', name: 'many', pick: { shown: hashes, ticked: hashes } })).rejects.toThrow('超过 300')
  await run({ op: 'merge', name: 'many' })
  // base plus the 301 new commits: the whole branch fast-forwards in.
  expect(cli('rev-list', '--count', 'HEAD')).toBe('302')
})
