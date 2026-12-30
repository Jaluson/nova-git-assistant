import { expect, test } from 'vitest'
import { repo, root, cli, run, commit, head, planOf, picks, c } from '../helpers/rewrite'

test('allows pushed commits and merges; refuses a moved HEAD, an operation in progress and bad plans', async () => {
  const full = planOf(picks(c))
  // Not complete, repeated, foreign.
  await expect(run({ op: 'rewrite', plan: planOf(picks(c.slice(1))) })).rejects.toThrow('没有覆盖')
  await expect(run({ op: 'rewrite', plan: planOf(picks([...c.slice(0, 4), c[0]!])) })).rejects.toThrow('不一致')
  await expect(run({ op: 'rewrite', plan: planOf(picks([...c.slice(0, 4), root])) })).rejects.toThrow('不一致')
  // First kept commit cannot be folded; a reword needs its message.
  await expect(
    run({ op: 'rewrite', plan: planOf([[c[0]!, 'squash'], ...picks(c.slice(1))]) }),
  ).rejects.toThrow('第一个保留的提交')
  await expect(
    run({ op: 'rewrite', plan: planOf([[c[0]!, 'drop'], [c[1]!, 'fixup'], ...picks(c.slice(2))]) }),
  ).rejects.toThrow('第一个保留的提交')
  await expect(
    run({ op: 'rewrite', plan: planOf([[c[0]!, 'reword'], ...picks(c.slice(1))]) }),
  ).rejects.toThrow('改说明需要填写新的说明')
  // HEAD moved after the plan was made.
  commit({ 'later.txt': 'x\n' }, 'later')
  await expect(run({ op: 'rewrite', plan: full })).rejects.toThrow('当前分支已变化')
  // Pushed: the range starts before a commit the remote has, which does not stop it.
  cli(repo, 'push', '-q', 'origin', `${c[1]}:refs/heads/other`)
  const now = cli(repo, 'rev-list', '--reverse', `${root}..HEAD`).split('\n')
  await run({ op: 'rewritePreview', plan: planOf(picks(now)) })
  // A merge commit in the range.
  cli(repo, 'switch', '-qc', 'side', now[4]!)
  const mergeBase = cli(repo, 'rev-parse', 'HEAD')
  commit({ 'side.txt': 's\n' }, 'side work')
  cli(repo, 'switch', '-q', 'main')
  commit({ 'main2.txt': 'm\n' }, 'main work')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  const afterMerge = cli(repo, 'rev-list', '--reverse', `${mergeBase}..HEAD`).split('\n')
  await run({ op: 'rewritePreview', plan: planOf(picks(afterMerge), { base: mergeBase }) })
  // An operation in progress.
  cli(repo, 'reset', '-q', '--hard', now[4]!)
  commit({ 'conflict.txt': 'one\n' }, 'conflict base')
  cli(repo, 'switch', '-qc', 'clash', 'HEAD~1')
  const clash = commit({ 'conflict.txt': 'two\n' }, 'clash')
  cli(repo, 'switch', '-q', 'main')
  commit({ 'conflict.txt': 'three\n' }, 'main side')
  expect(() => cli(repo, 'cherry-pick', clash)).toThrow()
  await expect(run({ op: 'rewrite', plan: planOf(picks([now[4]!]), { base: now[3]!, head: head() }) })).rejects.toThrow()
  cli(repo, 'cherry-pick', '--abort')
})
