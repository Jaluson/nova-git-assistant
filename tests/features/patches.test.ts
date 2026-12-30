import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import '../../src/main/git'
import { explain } from '../../src/main/git/errors'
import { buildPatch } from '../../src/shared/patch'
import { repo, cli, run, commitFile } from '../helpers/features'


test('explains common Git failures in Chinese and keeps the original output', () => {
  const raw = '! [rejected] main -> main (non-fast-forward)'
  expect(explain(raw)).toContain('远程有本地没有的提交')
  expect(explain(raw)).toContain(raw)
  expect(explain('fatal: cannot switch branch while cherry-picking')).toContain('请先完成或中止进行中的')
  expect(explain('something unknown')).toBe('something unknown')
})

test('builds partial patches for stage and for reverse application', () => {
  const diff = [
    'diff --git a/f b/f',
    'index 1..2 100644',
    '--- a/f',
    '+++ b/f',
    '@@ -1,3 +1,4 @@ fn',
    ' keep',
    '-old',
    '+new',
    '+extra',
    ' tail',
    '',
  ].join('\n')
  // Select only "+new" (index 2): "-old" stays as context, "+extra" is dropped.
  const staged = buildPatch(diff, 0, 2, 2, '@@ -1,3 +1,4 @@', 'stage')
  expect(staged).toContain('@@ -1,3 +1,4 @@ fn')
  expect(staged).toContain('\n old\n+new\n tail')
  expect(staged).not.toContain('+extra')
  // Reverse: unselected additions stay as context, unselected deletions disappear.
  const reverse = buildPatch(diff, 0, 2, 2, '@@ -1,3 +1,4 @@', 'unstage')
  expect(reverse).toContain('\n keep\n+new\n extra\n tail')
  expect(reverse).not.toContain('-old')
  expect(() => buildPatch(diff, 0, 0, 0, '@@ -1,3 +1,4 @@', 'stage')).toThrow('没有选中')
  expect(() => buildPatch(diff, 0, 1, 1, '@@ -9,9 +9,9 @@', 'stage')).toThrow('差异已变化')
  expect(() => buildPatch(diff, 1, 1, 1, '@@ -1,3 +1,4 @@', 'stage')).toThrow('差异已变化')
})

test('stages, unstages and discards single lines of a hunk', async () => {
  await commitFile('f', 'a\nb\nc\n')
  writeFileSync(join(repo, 'f'), 'a\nB\nc\nd\n')
  const header = (await run({ op: 'diff', side: 'work', path: 'f' })).split('\n').find((l) => l.startsWith('@@'))!
  const hunkHeader = header.slice(0, header.indexOf('@@', 2) + 2)
  // Lines: 0 " a", 1 "-b", 2 "+B", 3 " c", 4 "+d". Stage only "+d".
  await run({ op: 'patch', path: 'f', mode: 'stage', hunk: 0, from: 4, to: 4, header: hunkHeader })
  expect(cli('diff', '--cached')).toContain('+d')
  expect(cli('diff', '--cached')).not.toContain('+B')
  expect(readFileSync(join(repo, 'f'), 'utf8')).toBe('a\nB\nc\nd\n')
  // Unstage it again.
  const cached = (await run({ op: 'diff', side: 'index', path: 'f' })).split('\n')
  const index = cached.findIndex((l) => l === '+d') - cached.findIndex((l) => l.startsWith('@@')) - 1
  await run({ op: 'patch', path: 'f', mode: 'unstage', hunk: 0, from: index, to: index, header: cached.find((l) => l.startsWith('@@'))!.slice(0, cached.find((l) => l.startsWith('@@'))!.indexOf('@@', 2) + 2) })
  expect(cli('diff', '--cached')).toBe('')
  // Discard "+d" from the working tree only.
  await run({ op: 'patch', path: 'f', mode: 'discard', hunk: 0, from: 4, to: 4, header: hunkHeader })
  expect(readFileSync(join(repo, 'f'), 'utf8')).toBe('a\nB\nc\n')
})
