import { existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, commitFile } from '../helpers/features'


test('merges only the picked commits, and lists the ones already in HEAD as applied', async () => {
  await commitFile('f', 'base\n', 'base')
  cli('switch', '-c', 'feature')
  await commitFile('a', 'a\n', 'keep a')
  await commitFile('b', 'b\n', 'drop b')
  await commitFile('c', 'c\n', 'keep c')
  cli('switch', 'main')
  const hashOf = (subject: string) =>
    cli('log', '--format=%H %s', 'feature')
      .split('\n')
      .find((l) => l.endsWith(' ' + subject))!
      .slice(0, 40)
  const listed = await run({ op: 'mergeCandidates', name: 'feature' })
  expect(listed.more).toBe(false)
  expect(listed.commits.map((c) => c.subject)).toEqual(['keep c', 'drop b', 'keep a'])
  expect(listed.commits.some((c) => c.applied)).toBe(false)
  const shown = listed.commits.map((c) => c.hash)
  await expect(run({ op: 'merge', name: 'feature', pick: { shown, ticked: [] } })).rejects.toThrow('没有选择')
  await run({ op: 'merge', name: 'feature', pick: { shown, ticked: [hashOf('keep a'), hashOf('keep c')] } })
  expect(cli('log', '--format=%s', '-3')).toBe('keep c\nkeep a\nbase')
  expect(existsSync(join(repo, 'b'))).toBe(false)
  const again = await run({ op: 'mergeCandidates', name: 'feature' })
  expect(again.commits.map((c) => [c.subject, c.applied])).toEqual([
    ['keep c', true],
    ['drop b', false],
    ['keep a', true],
  ])
  // The one commit left: ticking every open commit is the whole-branch merge, so it is brought in.
  await run({ op: 'merge', name: 'feature', pick: { shown: [hashOf('drop b')], ticked: [hashOf('drop b')] } })
  expect(readFileSync(join(repo, 'b'), 'utf8')).toBe('b\n')
})

test('refuses a picked merge when the branch got commits after the list was read', async () => {
  await commitFile('f', 'base\n', 'base')
  cli('switch', '-c', 'feature')
  await commitFile('a', 'a\n', 'keep a')
  cli('switch', 'main')
  const shown = (await run({ op: 'mergeCandidates', name: 'feature' })).commits.map((c) => c.hash)
  cli('switch', 'feature')
  await commitFile('d', 'd\n', 'arrived later')
  cli('switch', 'main')
  await expect(run({ op: 'merge', name: 'feature', pick: { shown, ticked: shown } })).rejects.toThrow('新的提交')
  expect(existsSync(join(repo, 'd'))).toBe(false)
})

test('a picked commit that adds nothing after the earlier picks is kept empty, not left stalled', async () => {
  await commitFile('f', 'base\n', 'base')
  cli('switch', '-c', 'feature')
  await commitFile('g', 'one\n', 'add g')
  const first = cli('rev-parse', 'HEAD')
  cli('rm', '-q', 'g')
  cli('commit', '-qm', 'drop g')
  writeFileSync(join(repo, 'g'), 'one\n')
  cli('add', 'g')
  cli('commit', '-qm', 'add g again')
  const again = cli('rev-parse', 'HEAD')
  cli('switch', 'main')
  const shown = (await run({ op: 'mergeCandidates', name: 'feature' })).commits.map((c) => c.hash)
  await run({ op: 'merge', name: 'feature', pick: { shown, ticked: [first, again] } })
  expect((await run({ op: 'status' })).operation).toBe('')
  expect(cli('log', '--format=%s', '-2')).toBe('add g again\nadd g')
})

test('a picked merge that conflicts stops like a merge, and can be aborted', async () => {
  await commitFile('f', 'base\n', 'base')
  cli('switch', '-c', 'feature')
  await commitFile('f', 'theirs\n', 'theirs')
  await commitFile('g', 'g\n', 'other')
  cli('switch', 'main')
  await commitFile('f', 'ours\n', 'ours')
  const both = [cli('rev-parse', 'feature'), cli('rev-parse', 'feature~1')]
  await expect(run({ op: 'merge', name: 'feature', pick: { shown: both, ticked: [both[1]] } })).rejects.toThrow(/冲突/)
  expect((await run({ op: 'status' })).operation).toBe('cherry-pick')
  await run({ op: 'abort' })
  expect((await run({ op: 'status' })).operation).toBe('')
  expect(readFileSync(join(repo, 'f'), 'utf8')).toBe('ours\n')
})
