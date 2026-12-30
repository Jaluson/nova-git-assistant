import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { base, repo, root, cli, run, subjects, head, planOf, picks, c } from '../helpers/rewrite'

test('reword changes one message in the object store and leaves a dirty working tree alone', async () => {
  writeFileSync(join(repo, 'f1.txt'), 'edited\n')
  writeFileSync(join(repo, 'untracked.txt'), 'u\n')
  const before = cli(repo, 'status', '--porcelain')
  const tree = cli(repo, 'rev-parse', 'HEAD^{tree}')
  const preview = await run({
    op: 'rewritePreview',
    plan: planOf([[c[0]!, 'pick'], [c[1]!, 'pick'], [c[2]!, 'reword', 'third, reworded'], ...picks(c.slice(3))]),
  })
  expect(preview).toMatchObject({ path: 'memory', sameTree: true, prediction: { available: true, clean: true } })
  expect(preview.commits.map((x) => x.subject)).toEqual(['c1', 'c2', 'third, reworded', 'c4', 'c5'])

  const out = await run({
    op: 'rewrite',
    plan: planOf([[c[0]!, 'pick'], [c[1]!, 'pick'], [c[2]!, 'reword', 'third, reworded'], ...picks(c.slice(3))]),
  })
  expect(out).toBe('已整理 5 个提交')
  expect(subjects()).toEqual(['c1', 'c2', 'third, reworded', 'c4', 'c5'])
  expect(cli(repo, 'rev-parse', 'HEAD^{tree}')).toBe(tree)
  expect(cli(repo, 'status', '--porcelain')).toBe(before)
  expect(readFileSync(join(repo, 'f1.txt'), 'utf8')).toBe('edited\n')
  // Author and date are kept; the commit before the reworded one is untouched.
  expect(cli(repo, 'log', '-1', '--format=%an %ad', '--date=raw', 'HEAD~2')).toBe(
    cli(repo, 'show', '-s', '--format=%an %ad', '--date=raw', c[2]!),
  )
  expect(cli(repo, 'rev-parse', 'HEAD~3')).toBe(c[1])
  expect(cli(repo, 'rev-parse', '@{upstream}')).toBe(root)
})

test('rewritten commits are signed when the repository asks for it', async () => {
  const key = join(base, 'key')
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key])
  cli(repo, 'config', 'gpg.format', 'ssh')
  cli(repo, 'config', 'user.signingkey', key)
  cli(repo, 'config', 'commit.gpgsign', 'true')
  await run({ op: 'rewrite', plan: planOf([...picks(c.slice(0, 4)), [c[4]!, 'reword', 'signed']]) })
  expect(cli(repo, 'cat-file', 'commit', 'HEAD')).toContain('gpgsig')
})

test('the preview says what the rewrite then does', async () => {
  const plan = planOf([[c[1]!, 'pick'], [c[0]!, 'squash', 'first two'], [c[2]!, 'reword', 'third!'], [c[3]!, 'drop'], [c[4]!, 'fixup']])
  const preview = await run({ op: 'rewritePreview', plan })
  expect(preview.path).toBe('memory')
  expect(preview.sameTree).toBe(false)
  expect(preview.commits).toEqual([
    { from: [c[1], c[0]], subject: 'first two', action: 'pick' },
    { from: [c[2], c[4]], subject: 'third!', action: 'reword' },
  ])
  const treeBefore = cli(repo, 'rev-parse', 'HEAD^{tree}')
  expect(head()).toBe(c[4])
  await run({ op: 'rewrite', plan })
  expect(subjects()).toEqual(preview.commits.map((x) => x.subject))
  expect(cli(repo, 'rev-parse', 'HEAD^{tree}')).not.toBe(treeBefore)
  expect(existsSync(join(repo, 'f4.txt'))).toBe(false)
})
