import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })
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

test('lists what HEAD lacks from every branch, without merges and without changes it already has', async () => {
  await commitFile('f', 'base\n', 'base')
  expect((await run({ op: 'unmergedCommits' })).commits).toEqual([])
  cli('switch', '-c', 'one')
  await commitFile('a', 'a\n', 'picked already')
  await commitFile('b', 'b\n', 'only on one')
  cli('switch', '-c', 'two', 'main')
  await commitFile('c', 'c\n', 'only on two')
  cli('switch', '-c', 'side', 'main')
  await commitFile('s', 's\n', 'merged into two')
  cli('switch', 'two')
  cli('merge', '--no-edit', 'side')
  cli('switch', 'main')
  cli('update-ref', 'refs/remotes/origin/one', 'one')
  cli('cherry-pick', 'one~1')
  const subjects = async (hidden?: string[]) =>
    (await run({ op: 'unmergedCommits', hidden })).commits.map((c) => c.subject).sort()
  expect(await subjects()).toEqual(['merged into two', 'only on one', 'only on two'])
  // A branch is hidden by its name in the branch list; its commits stay while another branch has them.
  expect(await subjects(['one'])).toEqual(['merged into two', 'only on one', 'only on two'])
  expect(await subjects(['one', 'origin/one'])).toEqual(['merged into two', 'only on two'])
  // With HEAD on a commit of its own (detached), what is missing is measured from there.
  cli('switch', '--detach', 'two')
  expect(await subjects()).toEqual(['only on one', 'picked already', 'picked already'])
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

test('lists a remote-tracking branch alone, and merges from it', async () => {
  await commitFile('f', 'base\n', 'base')
  cli('switch', '-c', 'feature')
  await commitFile('r', 'r\n', 'remote work')
  const tip = cli('rev-parse', 'HEAD')
  cli('switch', 'main')
  cli('branch', '-D', 'feature')
  cli('update-ref', 'refs/remotes/origin/feature', tip)
  const listed = await run({ op: 'mergeCandidates', name: 'origin/feature' })
  expect(listed.commits.map((c) => c.subject)).toEqual(['remote work'])
  const hashes = listed.commits.map((c) => c.hash)
  await run({ op: 'merge', name: 'origin/feature', pick: { shown: hashes, ticked: hashes } })
  expect(readFileSync(join(repo, 'r'), 'utf8')).toBe('r\n')
})

test('a branch with more than 300 new commits lists the first 300 and can only be merged whole', async () => {
  await commitFile('f', 'base\n', 'base')
  // Built in one go with fast-import: 301 commits on top of main, each adding its own file.
  const script: string[] = []
  for (let i = 0; i < 301; i++) {
    const msg = `c${i}`
    script.push(
      'commit refs/heads/many',
      `committer T <t@example.invalid> ${1700000000 + i} +0000`,
      `data ${msg.length}`,
      msg,
      ...(i === 0 ? ['from refs/heads/main'] : []),
      `M 100644 inline f${i}.txt`,
      'data 2',
      'x\n',
    )
  }
  execFileSync('git', ['fast-import', '--quiet'], { cwd: repo, input: script.join('\n') + '\n' })
  const listed = await run({ op: 'mergeCandidates', name: 'many' })
  expect(listed.more).toBe(true)
  expect(listed.commits).toHaveLength(300)
  const hashes = listed.commits.map((c) => c.hash)
  await expect(run({ op: 'merge', name: 'many', pick: { shown: hashes, ticked: hashes } })).rejects.toThrow('超过 300')
  await run({ op: 'merge', name: 'many' })
  // base plus the 301 new commits: the whole branch fast-forwards in.
  expect(cli('rev-list', '--count', 'HEAD')).toBe('302')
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
