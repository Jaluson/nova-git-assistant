import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, subjects, head, planOf, picks, inProgress, conflictingRepo, finishRebase } from '../helpers/rewrite'

test('a conflicting replay is predicted, then runs as a rebase that stops half way', async () => {
  const k = conflictingRepo()
  const plan = planOf([[k.x2, 'pick'], [k.x1, 'pick'], [k.p, 'pick'], [k.q, 'pick'], [k.r, 'pick']], { base: k.base })
  const preview = await run({ op: 'rewritePreview', plan })
  expect(preview.path).toBe('rebase')
  expect(preview.prediction).toMatchObject({ available: true, clean: false })
  expect(preview.prediction.conflicts[0]).toMatchObject({ path: 'x.txt', step: 0 })
  const tip = head()
  const out = await run({ op: 'rewrite', plan })
  expect(out).toContain('冲突')
  expect(inProgress()).toBe(true)
  expect((await run({ op: 'status' })).operation).toBe('rebase')
  await run({ op: 'abort' })
  expect(inProgress()).toBe(false)
  expect(head()).toBe(tip)
  // The temporary editor script is gone.
  expect(existsSync(join(tmpdir(), 'nova-rebase-'))).toBe(false)
})

test('the rebase path rewords, drops, squashes and folds, and moves branches', async () => {
  const k = conflictingRepo()
  cli(repo, 'branch', 'at-p', k.p)
  cli(repo, 'branch', 'at-q', k.q)
  const out = await run({
    op: 'rewrite',
    plan: planOf(
      [[k.x2, 'pick'], [k.x1, 'pick'], [k.p, 'reword', 'p, reworded'], [k.q, 'squash', 'p and q'], [k.r, 'drop']],
      { base: k.base },
    ),
  })
  expect(out).toContain('冲突')
  await finishRebase()
  expect(subjects(`${k.base}..HEAD`)).toEqual(['x2', 'x1', 'p and q'])
  expect(existsSync(join(repo, 'r.txt'))).toBe(false)
  expect(existsSync(join(repo, 'q.txt'))).toBe(true)
  expect(readFileSync(join(repo, 'x.txt'), 'utf8')).toBe('1\n2\n')
  // Both branches follow into the folded commit.
  expect(cli(repo, 'rev-parse', 'at-q')).toBe(head())
  expect(cli(repo, 'rev-parse', 'at-p')).toBe(head())
})

test('the rebase path folds with fixup and keeps the target message', async () => {
  const k = conflictingRepo()
  await run({
    op: 'rewrite',
    plan: planOf(
      [[k.x2, 'pick'], [k.x1, 'pick'], [k.p, 'pick'], [k.q, 'fixup'], [k.r, 'reword', 'r, reworded']],
      { base: k.base },
    ),
  })
  await finishRebase()
  expect(subjects(`${k.base}..HEAD`)).toEqual(['x2', 'x1', 'p', 'r, reworded'])
  expect(cli(repo, 'show', '--name-only', '--format=', 'HEAD~1').split('\n').sort()).toEqual(['p.txt', 'q.txt'])
})

test('the rebase path needs a clean tracked tree', async () => {
  const k = conflictingRepo()
  writeFileSync(join(repo, 'p.txt'), 'dirty\n')
  await expect(
    run({ op: 'rewrite', plan: planOf([[k.x2, 'pick'], [k.x1, 'pick'], ...picks([k.p, k.q, k.r])], { base: k.base }) }),
  ).rejects.toThrow('请先提交或储藏已跟踪文件的更改')
  expect(inProgress()).toBe(false)
})
