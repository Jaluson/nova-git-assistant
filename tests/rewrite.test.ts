import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git } from '../src/main/git'
import type { Command, Result, RewriteAction } from '../src/shared/ipc'

// Rewrites of unpushed commits: in the object store (memory) and through a real rebase (taken when a replay
// conflicts), and splitting a commit. Everything runs in repositories under the system temp directory.
let base: string, repo: string, hub: string, git: Git, root: string
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>

/** Commits `files` (null deletes) with `message`; returns the new hash. */
function commit(files: Record<string, string | null>, message: string, cwd = repo) {
  for (const [name, text] of Object.entries(files)) {
    if (text === null) cli(cwd, 'rm', '-q', '--', name)
    else {
      writeFileSync(join(cwd, name), text)
      cli(cwd, 'add', '--', name)
    }
  }
  cli(cwd, 'commit', '-qm', message)
  return cli(cwd, 'rev-parse', 'HEAD')
}
const subjects = (range = `${root}..HEAD`) => cli(repo, 'log', '--reverse', '--format=%s', range).split('\n').filter(Boolean)
const head = () => cli(repo, 'rev-parse', 'HEAD')
type S = [string, RewriteAction, string?]
const planOf = (steps: S[], over: { base?: string; head?: string } = {}) => ({
  base: over.base ?? root,
  head: over.head ?? head(),
  steps: steps.map(([hash, action, message]) => ({ hash, action, ...(message ? { message } : {}) })),
})
const picks = (hashes: string[]): S[] => hashes.map((h) => [h, 'pick'])
const inProgress = () => existsSync(join(repo, '.git', 'rebase-merge'))

vi.setConfig({ testTimeout: 60000 })
let c: string[]
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-rewrite-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(
    join(base, 'config'),
    '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n[core]\n autocrlf = false\n',
  )
  git = new Git('git', new AbortController().signal, () => {})
  hub = join(base, 'hub.git')
  repo = join(base, 'repo')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  root = commit({ 'a.txt': 'root\n' }, 'root')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
  // Five unpushed commits, each in a file of its own: any reorder replays without a conflict.
  c = [1, 2, 3, 4, 5].map((n) => commit({ [`f${n}.txt`]: `${n}\n` }, `c${n}`))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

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
  expect(out).toBe('已整理 5 个提交；1 个在其他工作树检出的分支未移动')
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

test('refuses pushed commits, merge commits, a moved HEAD, an operation in progress and bad plans', async () => {
  const full = planOf(picks(c))
  // Not complete, repeated, foreign.
  await expect(run({ op: 'rewrite', plan: planOf(picks(c.slice(1))) })).rejects.toThrow('没有覆盖')
  await expect(run({ op: 'rewrite', plan: planOf(picks([...c.slice(0, 4), c[0]!])) })).rejects.toThrow('不一致')
  await expect(run({ op: 'rewrite', plan: planOf(picks([...c.slice(0, 4), root])) })).rejects.toThrow('不一致')
  // First kept commit cannot be folded; a reword needs its message.
  await expect(
    run({ op: 'rewrite', plan: planOf([[c[0]!, 'squash'], ...picks(c.slice(1))]) }),
  ).rejects.toThrow('第一个保留的提交')
  await expect(
    run({ op: 'rewrite', plan: planOf([[c[0]!, 'drop'], [c[1]!, 'fixup'], ...picks(c.slice(2))]) }),
  ).rejects.toThrow('第一个保留的提交')
  await expect(
    run({ op: 'rewrite', plan: planOf([[c[0]!, 'reword'], ...picks(c.slice(1))]) }),
  ).rejects.toThrow('改说明需要填写新的说明')
  // HEAD moved after the plan was made.
  commit({ 'later.txt': 'x\n' }, 'later')
  await expect(run({ op: 'rewrite', plan: full })).rejects.toThrow('当前分支已变化')
  // Pushed: the range starts before a commit the remote has.
  cli(repo, 'push', '-q', 'origin', `${c[1]}:refs/heads/other`)
  const now = cli(repo, 'rev-list', '--reverse', `${root}..HEAD`).split('\n')
  await expect(run({ op: 'rewrite', plan: planOf(picks(now)) })).rejects.toThrow('已推送')
  await expect(run({ op: 'rewritePreview', plan: planOf(picks(now)) })).rejects.toThrow('已推送')
  // A merge commit in the range.
  cli(repo, 'switch', '-qc', 'side', now[4]!)
  const mergeBase = cli(repo, 'rev-parse', 'HEAD')
  commit({ 'side.txt': 's\n' }, 'side work')
  cli(repo, 'switch', '-q', 'main')
  commit({ 'main2.txt': 'm\n' }, 'main work')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  const afterMerge = cli(repo, 'rev-list', '--reverse', `${mergeBase}..HEAD`).split('\n')
  await expect(
    run({ op: 'rewrite', plan: planOf(picks(afterMerge), { base: mergeBase }) }),
  ).rejects.toThrow('合并提交')
  // An operation in progress.
  cli(repo, 'reset', '-q', '--hard', now[4]!)
  commit({ 'conflict.txt': 'one\n' }, 'conflict base')
  cli(repo, 'switch', '-qc', 'clash', 'HEAD~1')
  const clash = commit({ 'conflict.txt': 'two\n' }, 'clash')
  cli(repo, 'switch', '-q', 'main')
  commit({ 'conflict.txt': 'three\n' }, 'main side')
  expect(() => cli(repo, 'cherry-pick', clash)).toThrow()
  await expect(run({ op: 'rewrite', plan: planOf(picks([now[4]!]), { base: now[3]!, head: head() }) })).rejects.toThrow()
  cli(repo, 'cherry-pick', '--abort')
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

/** A branch whose commits touch x.txt in turn: swapping the first two conflicts in the object store. */
function conflictingRepo() {
  const x1 = commit({ 'x.txt': '1\n', 'y1.txt': 'y\n' }, 'x1')
  const x2 = commit({ 'x.txt': '1\n2\n' }, 'x2')
  const p = commit({ 'p.txt': 'p\n' }, 'p')
  const q = commit({ 'q.txt': 'q\n' }, 'q')
  const r = commit({ 'r.txt': 'r\n' }, 'r')
  return { x1, x2, p, q, r, base: c[4]! }
}

/** Resolves every conflict the rebase stops at by taking the final x.txt, then continues until it ends. */
async function finishRebase() {
  for (let i = 0; i < 6 && inProgress(); i++) {
    writeFileSync(join(repo, 'x.txt'), '1\n2\n')
    cli(repo, 'add', 'x.txt')
    await run({ op: 'continue' }).catch(() => {})
  }
  expect(inProgress()).toBe(false)
}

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
