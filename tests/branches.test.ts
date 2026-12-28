import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })
import { Git, switchLimits } from '../src/main/git'
import type { Command, Result } from '../src/shared/ipc'

let base: string, repo: string, hub: string, other: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
function commit(cwd: string, name: string, text: string) {
  writeFileSync(join(cwd, name), text)
  cli(cwd, 'add', '--', name)
  cli(cwd, 'commit', '-qm', `${name} ${text}`)
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-branches-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  hub = join(base, 'hub.git')
  repo = join(base, 'repo')
  other = join(base, 'other')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  commit(repo, 'a.txt', 'one')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
  cli(base, 'clone', '-q', hub, 'other')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('switching with stash leaves every change, untracked files too, in the stash; a failed switch puts them back', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'a.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  writeFileSync(join(repo, 'a.txt'), 'local edit')
  writeFileSync(join(repo, 'new.txt'), 'untracked')
  // A plain switch refuses: the edit would be overwritten.
  await expect(run({ op: 'switch', name: 'topic' })).rejects.toThrow()
  await run({ op: 'switch', name: 'topic', stash: true })
  expect(cli(repo, 'branch', '--show-current')).toBe('topic')
  expect(cli(repo, 'status', '--porcelain')).toBe('')
  expect(cli(repo, 'stash', 'list', '--format=%s')).toMatch(/切换到 topic 前自动储藏（来自 main）/)
  // Back on main the stash restores the work.
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'stash', 'pop', '-q')
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('local edit')
  writeFileSync(join(repo, 'a.txt'), 'edit again')
  await expect(run({ op: 'switch', name: 'missing', stash: true })).rejects.toThrow()
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('edit again')
  expect(cli(repo, 'stash', 'list')).toBe('')
})

test('pull: fast-forward only refuses diverged history; merge and rebase bring it in', async () => {
  commit(other, 'b.txt', 'remote')
  cli(other, 'push', '-q')
  commit(repo, 'c.txt', 'local')
  await expect(run({ op: 'pull', remote: 'origin' })).rejects.toThrow()
  await run({ op: 'pull', remote: 'origin', mode: 'rebase' })
  expect(cli(repo, 'log', '--format=%s', '-3')).toBe('c.txt local\nb.txt remote\na.txt one')
  expect(cli(repo, 'rev-list', '--merges', '--count', 'HEAD')).toBe('0')
  commit(other, 'd.txt', 'remote2')
  cli(other, 'push', '-q')
  commit(repo, 'e.txt', 'local2')
  await run({ op: 'pull', remote: 'origin', mode: 'merge' })
  expect(cli(repo, 'rev-list', '--merges', '--count', 'HEAD')).toBe('1')
})

test('a rebase that stops on a conflict shows as a rebase and can be continued or aborted', async () => {
  commit(other, 'a.txt', 'theirs')
  cli(other, 'push', '-q')
  commit(repo, 'a.txt', 'mine')
  const before = cli(repo, 'rev-parse', 'HEAD')
  await expect(run({ op: 'pull', remote: 'origin', mode: 'rebase' })).rejects.toThrow()
  let s = await run({ op: 'status' })
  expect(s.operation).toBe('rebase')
  await expect(run({ op: 'continue' })).rejects.toThrow(/冲突/)
  // A pull is refused while the rebase waits.
  await expect(run({ op: 'pull', remote: 'origin' })).rejects.toThrow()
  await run({ op: 'abort' })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(before)
  await expect(run({ op: 'pull', remote: 'origin', mode: 'rebase' })).rejects.toThrow()
  writeFileSync(join(repo, 'a.txt'), 'resolved')
  await run({ op: 'stage', files: ['a.txt'] })
  await run({ op: 'continue' })
  s = await run({ op: 'status' })
  expect(s.operation).toBe('')
  expect(cli(repo, 'log', '--format=%s', '-2')).toBe('a.txt mine\na.txt theirs')
})

test('any local branch can be pushed; the first push sets its upstream', async () => {
  cli(repo, 'switch', '-qc', 'feature')
  commit(repo, 'f.txt', 'f')
  cli(repo, 'switch', '-q', 'main')
  await run({ op: 'pushBranch', name: 'feature', remote: 'origin' })
  expect(cli(hub, 'rev-parse', 'feature')).toBe(cli(repo, 'rev-parse', 'feature'))
  expect(cli(repo, 'rev-parse', '--abbrev-ref', 'feature@{upstream}')).toBe('origin/feature')
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
})

test('a force push keeps commits that others pushed since the last fetch', async () => {
  cli(repo, 'switch', '-qc', 'feature')
  commit(repo, 'f.txt', 'v1')
  cli(repo, 'push', '-q', '-u', 'origin', 'feature')
  cli(repo, 'commit', '-q', '--amend', '-m', 'rewritten')
  await expect(run({ op: 'pushBranch', name: 'feature', remote: 'origin' })).rejects.toThrow()
  // Someone else pushes to the branch; this repository has not fetched it.
  cli(other, 'fetch', '-q')
  cli(other, 'switch', '-q', 'feature')
  commit(other, 'g.txt', 'theirs')
  cli(other, 'push', '-q')
  const theirs = cli(hub, 'rev-parse', 'feature')
  await expect(run({ op: 'pushBranch', name: 'feature', remote: 'origin', force: true })).rejects.toThrow()
  expect(cli(hub, 'rev-parse', 'feature')).toBe(theirs)
  // Once fetched and still wanted, it goes through.
  cli(repo, 'fetch', '-q')
  await run({ op: 'pushBranch', name: 'feature', remote: 'origin', force: true })
  expect(cli(hub, 'log', '-1', '--format=%s', 'feature')).toBe('rewritten')
})

test('deleting a remote branch is refused if it moved since the last fetch; a pruning fetch marks the local branch gone', async () => {
  cli(repo, 'switch', '-qc', 'old')
  cli(repo, 'push', '-q', '-u', 'origin', 'old')
  cli(repo, 'switch', '-q', 'main')
  cli(other, 'fetch', '-q')
  cli(other, 'switch', '-q', 'old')
  commit(other, 'h.txt', 'late')
  cli(other, 'push', '-q')
  await expect(run({ op: 'deleteRemoteBranch', name: 'origin/old' })).rejects.toThrow()
  cli(repo, 'fetch', '-q')
  await run({ op: 'deleteRemoteBranch', name: 'origin/old' })
  expect(cli(hub, 'branch', '--list', 'old')).toBe('')
  // Deleted from elsewhere: a plain fetch keeps the remote branch, a pruning one removes it.
  cli(repo, 'push', '-q', '-u', 'origin', 'old')
  cli(other, 'push', '-q', 'origin', '--delete', 'old')
  await run({ op: 'fetch', remote: 'origin' })
  let s = await run({ op: 'status' })
  expect(s.branches.find((b) => b.name === 'old' && !b.remote)?.gone).toBeUndefined()
  await run({ op: 'fetch', remote: 'origin', prune: true })
  s = await run({ op: 'status' })
  expect(s.branches.some((b) => b.remote && b.name === 'origin/old')).toBe(false)
  expect(s.branches.find((b) => b.name === 'old' && !b.remote)?.gone).toBe(true)
})

test('branches carry the subject and author of their tip', async () => {
  const s = await run({ op: 'status' })
  expect(s.branches.find((b) => b.name === 'main' && !b.remote)).toMatchObject({ subject: 'a.txt one', author: 'T' })
})

test('compare lists commits on each side since the split and the files the head branch changed', async () => {
  cli(repo, 'switch', '-qc', 'feature')
  commit(repo, 'f.txt', 'one\n')
  commit(repo, 'a.txt', 'changed')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'm.txt', 'main side')
  const c = await run({ op: 'compare', base: 'main', head: 'feature' })
  expect(c.ahead.map((x) => x.subject)).toEqual(['a.txt changed', 'f.txt one\n'.trim()])
  expect(c.behind.map((x) => x.subject)).toEqual(['m.txt main side'])
  expect(c.files.map((f) => [f.path, f.status]).sort()).toEqual([
    ['a.txt', 'M'],
    ['f.txt', 'A'],
  ])
  expect(c.more).toBe(false)
  expect(await run({ op: 'compareDiff', base: 'main', head: 'feature', path: 'f.txt' })).toMatch(/^\+one$/m)
  // Remote branches and HEAD work too; unknown or ambiguous names are refused.
  expect((await run({ op: 'compare', base: 'origin/main', head: 'HEAD' })).ahead).toHaveLength(1)
  cli(repo, 'tag', 'feature')
  await expect(run({ op: 'compare', base: 'main', head: 'feature' })).rejects.toThrow(/同时是分支和标签/)
  await expect(run({ op: 'compare', base: 'main', head: 'nope' })).rejects.toThrow(/找不到/)
  await expect(run({ op: 'compare', base: 'main', head: '--output=x' })).rejects.toThrow()
})

test('deleteBranches removes merged branches and says which it kept: unmerged, checked out, or the current branch', async () => {
  cli(repo, 'branch', 'merged')
  cli(repo, 'switch', '-qc', 'unmerged')
  commit(repo, 'u.txt', 'only here')
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'branch', 'busy')
  cli(repo, 'worktree', 'add', '-q', join(base, 'wt'), 'busy')
  const r = await run({ op: 'deleteBranches', names: ['merged', 'unmerged', 'busy', 'main', 'origin/main'] })
  expect(r).toMatch(/^已删除 1 个分支；未删除：unmerged（未合并/)
  expect(r).toMatch(/busy（已在工作树中检出）/)
  expect(r).toMatch(/main（已在工作树中检出）/)
  expect(r).toMatch(/origin\/main（不是本地分支）/)
  const names = cli(repo, 'branch', '--format=%(refname:short)').split('\n')
  expect(names).toEqual(expect.arrayContaining(['main', 'unmerged', 'busy']))
  expect(names).not.toContain('merged')
  // When nothing can go, the command fails so the user sees why.
  await expect(run({ op: 'deleteBranches', names: ['unmerged'] })).rejects.toThrow(/没有删除任何分支/)
  await expect(run({ op: 'deleteBranches', names: ['bad..name'] })).rejects.toThrow()
})

test('history limited to chosen branches shows only their commits, and refuses names that are ambiguous', async () => {
  cli(repo, 'switch', '-qc', 'left')
  commit(repo, 'l.txt', 'left')
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'switch', '-qc', 'right')
  commit(repo, 'r.txt', 'right')
  cli(repo, 'switch', '-q', 'main')
  const subjects = async (refs: string[]) => (await run({ op: 'history', skip: 0, query: '', refs })).map((c) => c.subject)
  expect(await subjects(['left'])).toEqual(['l.txt left', 'a.txt one'])
  expect(await subjects(['left', 'right'])).toEqual(expect.arrayContaining(['l.txt left', 'r.txt right']))
  expect(await subjects(['right'])).not.toContain('l.txt left')
  cli(repo, 'tag', 'left')
  await expect(run({ op: 'history', skip: 0, query: '', refs: ['left'] })).rejects.toThrow(/同时是分支和标签/)
})

test('a pull does not rebase commits that another remote branch has', async () => {
  commit(repo, 'c.txt', 'local')
  cli(repo, 'push', '-q', 'origin', 'main:backup')
  cli(repo, 'fetch', '-q')
  commit(other, 'b.txt', 'remote')
  cli(other, 'push', '-q')
  const before = cli(repo, 'rev-parse', 'HEAD')
  await expect(run({ op: 'pull', remote: 'origin', mode: 'rebase' })).rejects.toThrow('已推送到远程')
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(before)
})

/**
 * Switches to `topic` with a local edit and an untracked file stashed first, and cancels while a filter of slow.txt keeps
 * Git busy: `clean` runs as the edit is stashed, `smudge` as topic's version is written. Returns how the switch ended.
 */
async function cancelledSwitch(during: 'clean' | 'smudge', seconds: number) {
  writeFileSync(join(repo, '.gitattributes'), 'slow.txt filter=slow\n')
  cli(repo, 'add', '.gitattributes')
  commit(repo, 'slow.txt', 'main')
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'slow.txt', 'topic version')
  cli(repo, 'switch', '-q', 'main')
  // Stashing an edit of slow.txt writes main's version back, which smudges too: that case edits another file.
  writeFileSync(join(repo, during === 'clean' ? 'slow.txt' : 'a.txt'), 'local edit')
  writeFileSync(join(repo, 'new.txt'), 'untracked')
  const busy = join(base, 'busy')
  // Only the first run waits: what comes after the cancel is as quick as ever.
  const mark = busy.replace(/\\/g, '/')
  cli(repo, 'config', `filter.slow.${during}`, `if [ ! -e "${mark}" ]; then echo x > "${mark}"; sleep ${seconds}; fi; cat`)
  const controller = new AbortController()
  const ended = new Git('git', controller.signal, () => {})
    .execute(repo, { op: 'switch', name: 'topic', stash: true })
    .then(() => 'switched', (e: Error) => e.message)
  await vi.waitUntil(() => existsSync(busy), { timeout: 15_000, interval: 20 })
  controller.abort()
  return ended
}

test('a switch cancelled while it stashes puts every change back', async () => {
  expect(await cancelledSwitch('clean', 1)).toBe('操作已取消')
  // The cancel did come while the stash was being made: its commit is still among the unreachable ones.
  const loose = cli(repo, 'fsck', '--unreachable', '--no-reflogs').split('\n').flatMap((l) => /^unreachable commit (\w+)/.exec(l)?.[1] ?? [])
  expect(loose.map((h) => cli(repo, 'log', '-1', '--format=%s', h)).join('\n')).toContain('切换到 topic 前自动储藏')
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  expect(readFileSync(join(repo, 'slow.txt'), 'utf8')).toBe('local edit')
  expect(readFileSync(join(repo, 'new.txt'), 'utf8')).toBe('untracked')
  expect(cli(repo, 'stash', 'list')).toBe('')
  expect(existsSync(join(repo, '.git/index.lock'))).toBe(false)
})

test('a cancel while the files are being switched lets that finish, with the changes in the stash', async () => {
  expect(await cancelledSwitch('smudge', 1)).toBe('switched')
  expect(cli(repo, 'branch', '--show-current')).toBe('topic')
  expect(readFileSync(join(repo, 'slow.txt'), 'utf8')).toBe('topic version')
  expect(cli(repo, 'status', '--porcelain')).toBe('')
  expect(cli(repo, 'stash', 'list', '--format=%s')).toContain('切换到 topic 前自动储藏')
  expect(existsSync(join(repo, '.git/index.lock'))).toBe(false)
})

test('a cancelled switch that does not come to an end is stopped, and says where the changes are', async () => {
  const { grace } = switchLimits
  switchLimits.grace = 100
  try {
    const message = await cancelledSwitch('smudge', 5)
    expect(message).toContain('操作已取消')
    expect(message).toContain('仍在最新的一条储藏中')
  } finally {
    switchLimits.grace = grace
  }
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  expect(cli(repo, 'show', 'stash@{0}:a.txt')).toBe('local edit')
  expect(cli(repo, 'show', 'stash@{0}^3:new.txt')).toBe('untracked')
})
