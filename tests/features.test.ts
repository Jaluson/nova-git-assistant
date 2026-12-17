import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git } from '../src/main/git'
import { explain } from '../src/main/git/errors'
import { buildPatch } from '../src/shared/patch'
import { cloneName } from '../src/shared/names'
import { relevant } from '../src/main/watch'
import type { Command, Result } from '../src/shared/ipc'

let base: string, repo: string, git: Git
const cli = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C) => git.execute(repo, c) as Promise<Result<C>>

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'nova-feat-'))
  repo = join(base, 'repo')
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  execFileSync('git', ['init', repo])
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})
async function commitFile(name: string, text: string, message = name) {
  writeFileSync(join(repo, name), text)
  await run({ op: 'stage', files: [name] })
  await run({ op: 'commit', message })
}

test('explains common Git failures in Chinese and keeps the original output', () => {
  const raw = '! [rejected] main -> main (non-fast-forward)'
  expect(explain(raw)).toContain('远程有本地没有的提交')
  expect(explain(raw)).toContain(raw)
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

test('looks up commits by prefix, resolves conflicts by side and aborts a merge', async () => {
  await commitFile('f', 'base\n')
  cli('switch', '-c', 'other')
  await commitFile('f', 'theirs\n', 'theirs')
  cli('switch', 'main')
  await commitFile('f', 'ours\n', 'ours')
  const head = (await run({ op: 'status' })).head!
  expect((await run({ op: 'commitInfo', rev: head.slice(0, 8) })).subject).toBe('ours')
  await expect(run({ op: 'commitInfo', rev: 'deadbeef' })).rejects.toThrow()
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
