import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, commit, subjects, head, c } from '../helpers/rewrite'

// ---- splitCommit

test('splitCommit makes one commit per group out of added, changed, deleted and renamed files', async () => {
  commit({ 'm.txt': 'm\n', 'd.txt': 'd\n', 'old.txt': 'moving file content\n' }, 'setup')
  const target = (() => {
    writeFileSync(join(repo, 'new.txt'), 'n\n')
    writeFileSync(join(repo, 'm.txt'), 'm2\n')
    renameSync(join(repo, 'old.txt'), join(repo, 'ren.txt'))
    cli(repo, 'rm', '-q', 'd.txt')
    cli(repo, 'add', '-A')
    cli(repo, 'commit', '-qm', 'big')
    return head()
  })()
  const after = commit({ 'after.txt': 'a\n' }, 'after')
  cli(repo, 'branch', 'at-big', target)
  cli(repo, 'branch', 'at-after', after)
  const tree = cli(repo, 'rev-parse', 'HEAD^{tree}')
  writeFileSync(join(repo, 'keep.txt'), 'untracked\n')

  const out = await run({
    op: 'splitCommit',
    hash: target,
    head: after,
    groups: [
      { files: ['new.txt', 'm.txt'], message: 'add and change' },
      { files: ['d.txt'], message: 'delete' },
      { files: ['ren.txt'], message: 'rename' },
    ],
  })
  expect(out).toBe('已把提交拆成 3 个')
  expect(subjects().slice(-5)).toEqual(['setup', 'add and change', 'delete', 'rename', 'after'])
  expect(cli(repo, 'rev-parse', 'HEAD^{tree}')).toBe(tree)
  expect(cli(repo, 'show', '--name-status', '--format=', 'HEAD~3').split('\n').sort()).toEqual(['A\tnew.txt', 'M\tm.txt'])
  expect(cli(repo, 'show', '--name-status', '--format=', 'HEAD~2')).toBe('D\td.txt')
  // The rename is a rename again once its commit holds the delete and the add.
  expect(cli(repo, 'show', '--name-status', '--format=', 'HEAD~1')).toBe('R100\told.txt\tren.txt')
  // The commit replayed on top keeps its message to the byte.
  const raw = execFileSync('git', ['cat-file', 'commit', 'HEAD'], { cwd: repo, encoding: 'utf8' })
  expect(raw.slice(raw.indexOf('\n\n') + 2)).toBe('after\n')
  expect(cli(repo, 'rev-parse', 'at-after')).toBe(head())
  expect(cli(repo, 'rev-parse', 'at-big')).toBe(cli(repo, 'rev-parse', 'HEAD~1'))
  expect(readFileSync(join(repo, 'keep.txt'), 'utf8')).toBe('untracked\n')
  expect(cli(repo, 'status', '--porcelain')).toBe('?? keep.txt')
  expect(existsSync(join(repo, 'old.txt'))).toBe(false)
})

test('splitCommit refuses a stale HEAD, uncovered, repeated or foreign files, pushed and merge commits', async () => {
  const two = commit({ 'g1.txt': '1\n', 'g2.txt': '2\n' }, 'two files')
  const groups = [
    { files: ['g1.txt'], message: 'one' },
    { files: ['g2.txt'], message: 'two' },
  ]
  const tip = head()
  await expect(run({ op: 'splitCommit', hash: two, head: c[4]!, groups })).rejects.toThrow('当前分支已变化')
  await expect(run({ op: 'splitCommit', hash: two, head: tip, groups: [groups[0]!, { files: ['g1.txt', 'g2.txt'], message: 'x' }] })).rejects.toThrow('只能分到一组')
  await expect(run({ op: 'splitCommit', hash: two, head: tip, groups: [groups[0]!, { files: ['f1.txt'], message: 'x' }] })).rejects.toThrow('不在这个提交中')
  await expect(run({ op: 'splitCommit', hash: two, head: tip, groups: [groups[0]!, { files: ['../x'], message: 'x' }] })).rejects.toThrow()
  await expect(
    run({ op: 'splitCommit', hash: two, head: tip, groups: [{ files: ['g1.txt'], message: 'one' }, { files: ['g1.txt'], message: 'dup' }] }),
  ).rejects.toThrow()
  // Needs a second group that covers g2.txt.
  const one = { op: 'splitCommit' as const, hash: two, head: tip, groups: [{ files: ['g1.txt'], message: 'one' }, { files: ['g1.txt'], message: 'one again' }] }
  await expect(run(one)).rejects.toThrow()
  expect(head()).toBe(tip)
  // A pushed commit.
  cli(repo, 'push', '-q', 'origin', `${c[1]}:refs/heads/other`)
  await expect(
    run({ op: 'splitCommit', hash: c[1]!, head: tip, groups: [{ files: ['f2.txt'], message: 'a' }, { files: ['f2.txt'], message: 'b' }] }),
  ).rejects.toThrow()
  // A merge commit.
  cli(repo, 'switch', '-qc', 'side', tip)
  commit({ 's.txt': 's\n' }, 'side')
  cli(repo, 'switch', '-q', 'main')
  commit({ 'm2.txt': 'm\n' }, 'main')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'side')
  await expect(
    run({ op: 'splitCommit', hash: head(), head: head(), groups: [{ files: ['s.txt'], message: 'a' }, { files: ['m2.txt'], message: 'b' }] }),
  ).rejects.toThrow('合并提交不能拆分')
})
