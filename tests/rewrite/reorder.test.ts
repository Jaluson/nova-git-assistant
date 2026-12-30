import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { base, repo, root, cli, run, subjects, head, planOf, picks, c } from '../helpers/rewrite'

test('reorder moves commits and drop removes files from the tree and the working tree', async () => {
  await run({ op: 'rewrite', plan: planOf(picks([c[4]!, c[3]!, c[2]!, c[1]!, c[0]!])) })
  expect(subjects()).toEqual(['c5', 'c4', 'c3', 'c2', 'c1'])
  const reordered = cli(repo, 'rev-list', '--reverse', `${root}..HEAD`).split('\n')
  writeFileSync(join(repo, 'untracked.txt'), 'u\n')
  await run({ op: 'rewrite', plan: planOf([...picks(reordered.slice(0, 2)), [reordered[2]!, 'drop'], ...picks(reordered.slice(3))]) })
  expect(subjects()).toEqual(['c5', 'c4', 'c2', 'c1'])
  expect(existsSync(join(repo, 'f3.txt'))).toBe(false)
  expect(existsSync(join(repo, 'f4.txt'))).toBe(true)
  expect(readFileSync(join(repo, 'untracked.txt'), 'utf8')).toBe('u\n')
  expect(cli(repo, 'status', '--porcelain')).toBe('?? untracked.txt')
})

test('drop is refused while tracked files have uncommitted changes, and nothing moves', async () => {
  writeFileSync(join(repo, 'f1.txt'), 'edited\n')
  const tip = head()
  await expect(
    run({ op: 'rewrite', plan: planOf([...picks(c.slice(0, 2)), [c[2]!, 'drop'], ...picks(c.slice(3))]) }),
  ).rejects.toThrow('请先提交或储藏已跟踪文件的更改')
  expect(head()).toBe(tip)
  expect(readFileSync(join(repo, 'f1.txt'), 'utf8')).toBe('edited\n')
})

test('branches at rewritten commits follow them; those checked out elsewhere stay', async () => {
  cli(repo, 'branch', 'at3', c[2]!)
  cli(repo, 'branch', 'at4', c[3]!)
  cli(repo, 'branch', 'at5', c[4]!)
  const worktree = join(base, 'wt')
  cli(repo, 'worktree', 'add', '-q', worktree, '-b', 'elsewhere', c[1]!)
  const out = await run({
    op: 'rewrite',
    plan: planOf([...picks(c.slice(0, 2)), [c[2]!, 'reword', 'third'], [c[3]!, 'drop'], [c[4]!, 'pick']]),
  })
  // Its commit is not rewritten, so there is nothing to report about it.
  expect(out).toBe('已整理 5 个提交')
  expect(subjects()).toEqual(['c1', 'c2', 'third', 'c5'])
  // at3 moved with its commit, at4 (dropped) with the commit before it, at5 with the new tip.
  expect(cli(repo, 'log', '-1', '--format=%s', 'at3')).toBe('third')
  expect(cli(repo, 'rev-parse', 'at4')).toBe(cli(repo, 'rev-parse', 'at3'))
  expect(cli(repo, 'rev-parse', 'at5')).toBe(head())
  expect(cli(repo, 'rev-parse', 'elsewhere')).toBe(c[1])
})

test('a branch checked out in another working tree is reported, not moved', async () => {
  const worktree = join(base, 'wt')
  cli(repo, 'worktree', 'add', '-q', worktree, '-b', 'elsewhere', c[2]!)
  const out = await run({
    op: 'rewrite',
    plan: planOf([...picks(c.slice(0, 2)), [c[2]!, 'reword', 'third'], ...picks(c.slice(3))]),
  })
  expect(out).toBe('已整理 5 个提交；1 个在其他工作树检出的分支未移动')
  expect(cli(repo, 'rev-parse', 'elsewhere')).toBe(c[2])
})
