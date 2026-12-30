import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, root, cli, run, subjects, planOf, picks, c } from '../helpers/rewrite'

test('fixup folds a commit into the one before and keeps its message', async () => {
  const out = await run({
    op: 'rewrite',
    plan: planOf([[c[0]!, 'pick'], [c[1]!, 'pick'], [c[2]!, 'pick'], [c[3]!, 'fixup'], [c[4]!, 'pick']]),
  })
  expect(out).toBe('已整理 5 个提交')
  expect(subjects()).toEqual(['c1', 'c2', 'c3', 'c5'])
  expect(cli(repo, 'show', '--name-only', '--format=', 'HEAD~1').split('\n').sort()).toEqual(['f3.txt', 'f4.txt'])
})

test('dropping the newest commit alone moves the branch back to its parent', async () => {
  const parent = cli(repo, 'rev-parse', 'HEAD~1')
  await run({ op: 'rewrite', plan: planOf([[c[4]!, 'drop']], { base: parent }) })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(parent)
  expect(subjects()).toEqual(['c1', 'c2', 'c3', 'c4'])
  expect(existsSync(join(repo, 'f5.txt'))).toBe(false)
})

test('squash joins both messages, or takes the one the user wrote', async () => {
  await run({
    op: 'rewrite',
    plan: planOf([[c[0]!, 'pick'], [c[1]!, 'squash'], ...picks(c.slice(2))]),
  })
  expect(cli(repo, 'log', '-1', '--format=%B', 'HEAD~3')).toBe('c1\n\nc2')
  const now = cli(repo, 'rev-list', '--reverse', `${root}..HEAD`).split('\n')
  await run({
    op: 'rewrite',
    plan: planOf([[now[0]!, 'pick'], [now[1]!, 'squash', 'merged by hand'], ...picks(now.slice(2))]),
  })
  expect(cli(repo, 'log', '-1', '--format=%B', 'HEAD~2')).toBe('merged by hand')
})
