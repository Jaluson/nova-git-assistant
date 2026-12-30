import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { cloneName } from '../../src/shared/names'
import { relevant } from '../../src/main/watch'
import { base, repo, cli, run, commitFile } from '../helpers/features'


test('looks up commits by prefix, resolves conflicts by side and aborts a merge', async () => {
  await commitFile('f', 'base\n')
  cli('switch', '-c', 'other')
  await commitFile('f', 'theirs\n', 'theirs')
  cli('switch', 'main')
  await commitFile('f', 'ours\n', 'ours')
  const head = (await run({ op: 'status' })).head!
  expect((await run({ op: 'commitInfo', rev: head.slice(0, 8) })).subject).toBe('ours')
  await expect(run({ op: 'commitInfo', rev: 'deadbeef' })).rejects.toThrow()
  // A jump to a branch asks by its full ref.
  expect((await run({ op: 'commitInfo', rev: 'refs/heads/other' })).subject).toBe('theirs')
  await expect(run({ op: 'commitInfo', rev: 'refs/heads/other~1' })).rejects.toThrow()
  await expect(run({ op: 'merge', name: 'other' })).rejects.toThrow(/冲突/)
  let s = await run({ op: 'status' })
  expect(s.operation).toBe('merge')
  await run({ op: 'resolveTheirs', files: ['f'] })
  expect(readFileSync(join(repo, 'f'), 'utf8')).toBe('theirs\n')
  await run({ op: 'abort' })
  s = await run({ op: 'status' })
  expect(s.operation).toBe('')
  expect(readFileSync(join(repo, 'f'), 'utf8')).toBe('ours\n')
  await expect(run({ op: 'abort' })).rejects.toThrow('没有可以中止')
})

test('cherry-picks and reverts, creates a branch from a commit, and prunes merged branches', async () => {
  await commitFile('f', '1\n', 'one')
  const first = (await run({ op: 'status' })).head!
  await commitFile('f', '2\n', 'two')
  const second = (await run({ op: 'status' })).head!
  await run({ op: 'revert', hash: second })
  expect(readFileSync(join(repo, 'f'), 'utf8')).toBe('1\n')
  await run({ op: 'create', name: 'old', from: first })
  expect(cli('rev-parse', 'HEAD')).toBe(first)
  await run({ op: 'switch', name: 'main' })
  await run({ op: 'create', name: 'extra', from: 'main' })
  await run({ op: 'switch', name: 'main' })
  const s = await run({ op: 'status' })
  const merged = s.branches.filter((b) => !b.remote && b.merged && b.name !== 'main').map((b) => b.name)
  expect(merged).toContain('extra')
  await run({ op: 'pruneMerged', names: merged })
  expect(cli('branch', '--list', 'extra')).toBe('')
  await expect(run({ op: 'pruneMerged', names: ['main'] })).rejects.toThrow('没有可清理')
})

test('detects a missing identity and sets it', async () => {
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n')
  expect((await run({ op: 'status' })).identity).toBe(false)
  await run({ op: 'setIdentity', name: 'New Name', email: 'new@example.invalid' })
  expect((await run({ op: 'status' })).identity).toBe(true)
  await expect(run({ op: 'setIdentity', name: 'a<b', email: 'x@y' })).rejects.toThrow('无效字符')
})

test('derives folder names from clone addresses', () => {
  expect(cloneName('https://example.invalid/team/project.git')).toBe('project')
  expect(cloneName('git@example.invalid:team/tool')).toBe('tool')
  expect(cloneName('C:\\repos\\local.git\\')).toBe('local')
  expect(() => cloneName('https://')).toThrow()
  expect(() => cloneName('https://example.invalid/con')).toThrow()
})

test('only refs, HEAD and the index inside .git, and no lock files, trigger a refresh', () => {
  expect(relevant('src\\a.ts')).toBe(true)
  expect(relevant('.git\\HEAD')).toBe(true)
  expect(relevant('.git/index')).toBe(true)
  expect(relevant('.git/refs/heads/main')).toBe(true)
  expect(relevant('.git/objects/ab/cdef')).toBe(false)
  expect(relevant('.git/index.lock')).toBe(false)
  expect(relevant('node_modules/x/y.js')).toBe(false)
})
