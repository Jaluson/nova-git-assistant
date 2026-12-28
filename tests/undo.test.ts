import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Git } from '../src/main/git'
import { limits, record, steps } from '../src/main/git/undo'
import type { Command, Result } from '../src/shared/ipc'

// The operation log: every write that moves a local ref is recorded under refs/nova/undo/, and can be undone and redone.
vi.setConfig({ testTimeout: 60_000 })
let base: string, repo: string, hub: string, git: Git
const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
const head = () => cli(repo, 'rev-parse', 'HEAD')
const refs = (cwd = repo) => cli(cwd, 'for-each-ref', '--format=%(refname)', 'refs/nova').split('\n').filter(Boolean)
function commit(name: string, text: string) {
  writeFileSync(join(repo, name), text)
  cli(repo, 'add', '--', name)
  cli(repo, 'commit', '-qm', `${name} ${text}`)
}
async function commitVia(name: string, text: string, message = `${name} ${text}`) {
  writeFileSync(join(repo, name), text)
  cli(repo, 'add', '--', name)
  await run({ op: 'commit', message })
}
const log = () => run({ op: 'undoLog' })

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-undo-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  hub = join(base, 'hub.git')
  repo = join(base, 'repo')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  commit('a.txt', 'one')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
})
afterEach(() => {
  limits.keep = 50
  limits.days = 30
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

test('a commit is recorded, undone and redone', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  const second = head()
  const [entry] = await log()
  expect(entry).toMatchObject({ op: 'commit', undoable: true, refs: [{ name: 'main', before: first, after: second }] })
  expect(entry.id).toMatch(/^\d{1,20}$/)
  expect(await run({ op: 'undo', id: entry.id })).toContain('已撤销')
  expect(head()).toBe(first)
  expect(existsSync(join(repo, 'b.txt'))).toBe(false)
  // The undo is itself an entry, and undoing that redoes the commit.
  const [redo, ...rest] = await log()
  expect(redo).toMatchObject({ op: 'undo', undoable: true })
  expect(rest[0]).toMatchObject({ op: 'commit', undoable: false })
  await run({ op: 'undo', id: redo.id })
  expect(head()).toBe(second)
  expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('two')
})

test('several steps go back and forth', async () => {
  const start = head()
  const tips = [start]
  for (const n of ['b', 'c', 'd']) {
    await commitVia(`${n}.txt`, n)
    tips.push(head())
  }
  const commits = (await log()).filter((e) => e.op === 'commit')
  expect(commits).toHaveLength(3)
  // Newest first: undo d, then c, then b.
  for (const e of commits) await run({ op: 'undo', id: e.id })
  expect(head()).toBe(start)
  const undos = (await log()).filter((e) => e.op === 'undo' && e.undoable)
  expect(undos.length).toBeGreaterThanOrEqual(1)
  // Redo in the order the undos were made, newest undo first.
  for (const e of (await log()).filter((x) => x.op === 'undo').slice(0, 3)) await run({ op: 'undo', id: e.id })
  expect(head()).toBe(tips[3])
  expect(readFileSync(join(repo, 'd.txt'), 'utf8')).toBe('d')
})

test('an amend that keeps the files is undone without touching the working tree', async () => {
  // Only a commit no remote has can be amended.
  await commitVia('b.txt', 'two')
  const before = head()
  await run({ op: 'commit', message: 'a better title', amend: true })
  const after = head()
  expect(after).not.toBe(before)
  // Untracked and unrelated edits stay out of the way: same tree, so only the branch moves.
  writeFileSync(join(repo, 'a.txt'), 'edited')
  writeFileSync(join(repo, 'new.txt'), 'x')
  const [entry] = await log()
  expect(entry).toMatchObject({ op: 'commit', undoable: true })
  await run({ op: 'undo', id: entry.id })
  expect(head()).toBe(before)
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('edited')
})

test('resetTo is recorded; undoing it needs clean tracked files', async () => {
  await commitVia('b.txt', 'two')
  const second = head()
  await run({ op: 'resetTo', hash: cli(repo, 'rev-parse', 'HEAD^'), mode: 'soft' })
  const [entry] = await log()
  expect(entry.op).toBe('resetTo')
  // The soft reset left b.txt staged, so putting the commit back would have to change tracked files.
  expect(entry).toMatchObject({ undoable: false })
  expect(entry.reason).toContain('未提交')
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow('未提交')
  await run({ op: 'stashPush', untracked: false })
  const reset = (await log()).find((e) => e.op === 'resetTo')!
  expect(reset.undoable).toBe(true)
  await run({ op: 'undo', id: reset.id })
  expect(head()).toBe(second)
})

test('switch and create move HEAD, and undoing puts it back', async () => {
  await run({ op: 'create', name: 'feature' })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature')
  const created = (await log())[0]
  expect(created.op).toBe('create')
  expect(created.refs.map((r) => r.name).sort()).toEqual(['HEAD', 'feature'])
  await run({ op: 'undo', id: created.id })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  expect(cli(repo, 'branch', '--list', 'feature')).toBe('')
  // Redo brings the branch and the checkout back.
  await run({ op: 'undo', id: (await log())[0].id })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature')

  await run({ op: 'switch', name: 'main' })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  const switched = (await log())[0]
  expect(switched.op).toBe('switch')
  await run({ op: 'undo', id: switched.id })
  expect(cli(repo, 'branch', '--show-current')).toBe('feature')
})

test('deleted branches come back', async () => {
  cli(repo, 'branch', 'one')
  cli(repo, 'branch', 'two')
  const tip = head()
  await run({ op: 'delete', name: 'one' })
  const deleted = (await log())[0]
  expect(deleted).toMatchObject({ op: 'delete', refs: [{ name: 'one', before: tip, after: '' }] })
  await run({ op: 'undo', id: deleted.id })
  expect(cli(repo, 'rev-parse', 'one')).toBe(tip)

  await run({ op: 'deleteBranches', names: ['one', 'two'] })
  const many = (await log())[0]
  expect(many.refs.map((r) => r.name).sort()).toEqual(['one', 'two'])
  await run({ op: 'undo', id: many.id })
  expect(cli(repo, 'branch', '--list', 'one', 'two').split('\n')).toHaveLength(2)
})

test('a fast-forward merge is undone by moving the branch back, and redone', async () => {
  const start = head()
  cli(repo, 'switch', '-qc', 'topic')
  commit('t.txt', 't')
  const topic = head()
  cli(repo, 'switch', '-q', 'main')
  await run({ op: 'merge', name: 'topic' })
  const merged = (await log())[0]
  expect(merged.op).toBe('merge')
  expect(head()).toBe(topic)
  await run({ op: 'undo', id: merged.id })
  expect(head()).toBe(start)
  expect(cli(repo, 'rev-parse', 'topic')).toBe(topic)
  await run({ op: 'undo', id: (await log())[0].id })
  expect(head()).toBe(topic)
})

test('a detached checkout and a commit made there can be undone', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  await run({ op: 'checkout', hash: first })
  expect(cli(repo, 'branch', '--show-current')).toBe('')
  const checkedOut = (await log())[0]
  expect(checkedOut.op).toBe('checkout')
  await run({ op: 'undo', id: checkedOut.id })
  expect(cli(repo, 'branch', '--show-current')).toBe('main')

  await run({ op: 'checkout', hash: first })
  await commitVia('c.txt', 'three')
  const detachedCommit = (await log())[0]
  expect(detachedCommit.refs.map((r) => r.name)).toEqual(['HEAD'])
  expect(detachedCommit.undoable).toBe(true)
  // Dirty tracked files refuse a detached move.
  writeFileSync(join(repo, 'a.txt'), 'dirty')
  await expect(run({ op: 'undo', id: detachedCommit.id })).rejects.toThrow('未提交')
  cli(repo, 'checkout', '-q', '--', 'a.txt')
  await run({ op: 'undo', id: detachedCommit.id })
  expect(head()).toBe(first)
  expect(cli(repo, 'branch', '--show-current')).toBe('')
})

test('an entry is refused when something changed after it', async () => {
  await commitVia('b.txt', 'two')
  const firstEntry = (await log())[0]
  await commitVia('c.txt', 'three')
  const entries = await log()
  expect(entries[0].undoable).toBe(true)
  const stale = entries.find((e) => e.id === firstEntry.id)!
  expect(stale.undoable).toBe(false)
  expect(stale.reason).toContain('之后又有改动')
  const tip = head()
  await expect(run({ op: 'undo', id: firstEntry.id })).rejects.toThrow('之后又有改动')
  expect(head()).toBe(tip)
})

test('pushed commits cannot be undone', async () => {
  await commitVia('b.txt', 'two')
  cli(repo, 'push', '-q', 'origin', 'main')
  const entry = (await log())[0]
  expect(entry).toMatchObject({ op: 'commit', undoable: false })
  expect(entry.reason).toContain('已推送')
  const tip = head()
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow('已推送')
  expect(head()).toBe(tip)
})

test('files that would have to change must be clean', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  const second = head()
  writeFileSync(join(repo, 'a.txt'), 'local edit')
  const entry = (await log())[0]
  expect(entry.undoable).toBe(false)
  expect(entry.reason).toContain('未提交')
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow('未提交')
  expect(head()).toBe(second)
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('local edit')
  cli(repo, 'checkout', '-q', '--', 'a.txt')
  await run({ op: 'undo', id: entry.id })
  expect(head()).toBe(first)
})

test('an operation in progress blocks undoing', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit('a.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  commit('a.txt', 'main')
  await commitVia('z.txt', 'z')
  await run({ op: 'merge', name: 'topic' }).catch(() => undefined)
  const entries = await log()
  expect(entries.every((e) => !e.undoable)).toBe(true)
  expect(entries[0].reason).toContain('进行中')
})

test('old entries are pruned by count and by age', async () => {
  limits.keep = 10
  for (let i = 0; i < 12; i++) await run({ op: 'create', name: `b${i}` })
  expect(refs()).toHaveLength(10)
  expect((await log()).length).toBe(10)

  limits.keep = 500
  const old = `refs/nova/undo/${(Date.now() - 40 * 86_400_000) * 100}`
  cli(repo, 'update-ref', old, head())
  const recent = `refs/nova/undo/${(Date.now() - 2 * 86_400_000) * 100}`
  cli(repo, 'update-ref', recent, head())
  await run({ op: 'create', name: 'fresh' })
  expect(refs()).not.toContain(old)
  expect(refs()).toContain(recent)
})

test('undoClear removes every entry', async () => {
  await commitVia('b.txt', 'two')
  await run({ op: 'create', name: 'x' })
  expect(refs().length).toBeGreaterThan(1)
  await run({ op: 'undoClear' })
  expect(refs()).toEqual([])
  expect(await log()).toEqual([])
})

test('the log never goes to a remote', async () => {
  await commitVia('b.txt', 'two')
  await run({ op: 'create', name: 'x' })
  expect(refs().length).toBeGreaterThan(0)
  cli(repo, 'push', '-q', 'origin', 'main', 'x')
  cli(repo, 'push', '-q', '--all', 'origin')
  expect(refs(hub)).toEqual([])
  const other = join(base, 'other')
  cli(base, 'clone', '-q', hub, other)
  cli(other, 'fetch', '-q', 'origin')
  expect(refs(other)).toEqual([])
})

test('entries parents keep the old commits alive and the tree is empty', async () => {
  const first = head()
  await commitVia('b.txt', 'two')
  const [id] = refs()
  expect(cli(repo, 'rev-parse', `${id}^{tree}`)).toBe('4b825dc642cb6eb9a060e54bf8d69288fbee4904')
  expect(cli(repo, 'rev-list', '--parents', '-n', '1', id).split(' ').slice(1)).toEqual([first])
  expect(JSON.parse(cli(repo, 'log', '-1', '--format=%B', id))).toMatchObject({ op: 'commit' })
})

test('a log that cannot be written does not fail the operation', async () => {
  // A ref named refs/nova/undo blocks every refs/nova/undo/<id> (a file where a folder is needed).
  cli(repo, 'update-ref', 'refs/nova/undo', head())
  const result = await record(ctxOf(), 'create', async () => {
    cli(repo, 'branch', 'made')
    return '已创建'
  })
  expect(result).toContain('已创建')
  expect(result).toContain('未能写入操作记录')
  expect(cli(repo, 'branch', '--list', 'made')).toContain('made')
})

test('a failing operation is still recorded and rethrown', async () => {
  await expect(
    record(ctxOf(), 'create', async () => {
      cli(repo, 'branch', 'half')
      throw new Error('boom')
    }),
  ).rejects.toThrow('boom')
  expect((await log())[0]).toMatchObject({ op: 'create', refs: [{ name: 'half' }] })
})

test('a rebase that stops at a conflict is not recorded', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit('a.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  commit('a.txt', 'main')
  cli(repo, 'switch', '-q', 'topic')
  const before = (await log()).length
  await run({ op: 'rebase', onto: 'main' }).catch(() => undefined)
  expect(cli(repo, 'status', '--porcelain=v1', '-b')).toContain('no branch')
  // Detached mid-rebase and no branch moved yet: nothing to undo.
  expect(await log()).toHaveLength(before)
  writeFileSync(join(repo, 'a.txt'), 'resolved')
  cli(repo, 'add', '--', 'a.txt')
  await run({ op: 'continue' })
  expect(cli(repo, 'branch', '--show-current')).toBe('topic')
})

test('undo refuses bad ids and unknown entries', async () => {
  await expect(run({ op: 'undo', id: '999' })).rejects.toThrow('找不到')
})

// A context for calling record directly, built the way Git.execute builds one.
function ctxOf() {
  const g = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] })
  const call = async (args: string[], opts: { input?: string; allowOne?: boolean } = {}) => {
    try {
      return g(args, opts.input)
    } catch (e) {
      if (opts.allowOne && (e as { status?: number }).status === 1) return ''
      throw new Error(String((e as { stderr?: string }).stderr ?? e), { cause: e })
    }
  }
  return { git: call, operation: async () => '', write: async (a: string[]) => (await call(a)).trim() } as unknown as Parameters<typeof record>[0]
}

test('pushTo sends a branch only up to one commit, fast-forward only', async () => {
  commit('b.txt', 'two')
  const second = head()
  commit('c.txt', 'three')
  const third = head()
  await run({ op: 'pushTo', remote: 'origin', hash: second, branch: 'main' })
  expect(cli(hub, 'rev-parse', 'main')).toBe(second)
  // A new branch on the remote is fine too.
  await run({ op: 'pushTo', remote: 'origin', hash: third, branch: 'side' })
  expect(cli(hub, 'rev-parse', 'side')).toBe(third)
  await run({ op: 'pushTo', remote: 'origin', hash: third, branch: 'main' })
  expect(cli(hub, 'rev-parse', 'main')).toBe(third)
  // Going back is not a fast-forward, and nothing changes on the remote.
  await expect(run({ op: 'pushTo', remote: 'origin', hash: second, branch: 'main' })).rejects.toThrow('不是快进')
  expect(cli(hub, 'rev-parse', 'main')).toBe(third)
})

test('pushTo refuses a diverged history, bad names and unknown remotes or commits', async () => {
  const other = join(base, 'other')
  cli(base, 'clone', '-q', hub, other)
  commit('b.txt', 'mine')
  const mine = head()
  writeFileSync(join(other, 'x.txt'), 'theirs')
  cli(other, 'add', '--', 'x.txt')
  cli(other, 'commit', '-qm', 'theirs')
  cli(other, 'push', '-q', 'origin', 'main')
  cli(repo, 'fetch', '-q', 'origin')
  await expect(run({ op: 'pushTo', remote: 'origin', hash: mine, branch: 'main' })).rejects.toThrow('不是快进')
  await expect(run({ op: 'pushTo', remote: 'nowhere', hash: mine, branch: 'main' })).rejects.toThrow('远程不存在')
  await expect(run({ op: 'pushTo', remote: 'origin', hash: 'f'.repeat(40), branch: 'main' })).rejects.toThrow('找不到该提交')
  await expect(run({ op: 'pushTo', remote: 'origin', hash: mine, branch: '-x' })).rejects.toThrow()
  expect(cli(hub, 'rev-parse', 'main')).not.toBe(mine)
})

test('undo and redo walk the log like two stacks', () => {
  // Newest first, as the log lists them.
  const log = (...e: { id: string; undoes?: string }[]) => [...e].reverse()
  expect(steps(log({ id: '1' }, { id: '2' }, { id: '3' }))).toEqual({ back: '3', forward: undefined })
  // Undoing 3, then 2: the next step back is 1; the next redo undoes the undo of 2.
  const undone = log({ id: '1' }, { id: '2' }, { id: '3' }, { id: '4', undoes: '3' }, { id: '5', undoes: '2' })
  expect(steps(undone)).toEqual({ back: '1', forward: '5' })
  // Redoing 2 (undoing 5) makes that redo the next step back; the undo of 3 is the next redo.
  expect(steps([{ id: '6', undoes: '5' }, ...undone])).toEqual({ back: '6', forward: '4' })
  // A new operation empties the redo stack.
  expect(steps([{ id: '6' }, ...undone])).toEqual({ back: '6', forward: undefined })
  // Undoing an older entry out of order is an ordinary operation.
  expect(steps(log({ id: '1' }, { id: '2' }, { id: '3', undoes: '1' }))).toEqual({ back: '3', forward: undefined })
  // Once pruning removed what an undo undid, neither step re-applies it.
  expect(steps(log({ id: '4', undoes: '3' }, { id: '5' }))).toEqual({ back: '5', forward: undefined })
  expect(steps(log({ id: '4', undoes: '3' }))).toEqual({ back: undefined, forward: undefined })
})

test('a branch another working tree has checked out is not moved under it', async () => {
  cli(repo, 'switch', '-qc', 'side')
  await commitVia('s.txt', 'side')
  const tip = head()
  cli(repo, 'switch', '-q', 'main')
  const other = join(base, 'other')
  cli(repo, 'worktree', 'add', '-q', other, 'side')
  const entry = (await log()).find((e) => e.op === 'commit')!
  expect(entry).toMatchObject({ undoable: false, reason: expect.stringContaining('其他工作树') })
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow(/其他工作树/)
  expect(cli(repo, 'rev-parse', 'side')).toBe(tip)
})

test('undoing the deletion of a branch brings its upstream back', async () => {
  cli(repo, 'branch', 'topic')
  cli(repo, 'push', '-q', '-u', 'origin', 'topic')
  const upstream = () => cli(repo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/topic')
  await run({ op: 'delete', name: 'topic' })
  await run({ op: 'undo', id: (await log())[0]!.id })
  expect(upstream()).toBe('origin/topic')
  // Redone, the branch goes with its settings; undone once more, both are back.
  await run({ op: 'undo', id: (await log())[0]!.id })
  expect(cli(repo, 'config', '--local', '--list')).not.toContain('branch.topic.')
  await run({ op: 'undo', id: (await log())[0]!.id })
  expect(upstream()).toBe('origin/topic')
})
