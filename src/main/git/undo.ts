// The operation log under refs/nova/undo/ and undoing its entries.
import type { UndoEntry } from '../../shared/ipc'
import { unlogged } from '../../shared/results'
import type { RepoCtx } from './context'
import { localBranches, updateRefs } from './plumbing'
import { dropRecords, isId, limits, pruneRecords, readRecords, saveRecord } from './records'
import { checkName, lines, records } from './shared'

/** Operations whose ref moves are recorded. */
export const RECORDED = new Set([
  'commit',
  'cherryPick',
  'revert',
  'merge',
  'pull',
  'rebase',
  'resetTo',
  'undoCommit',
  'rewrite',
  'splitCommit',
  'checkout',
  'switch',
  'track',
  'create',
  'delete',
  'deleteBranches',
  'pruneMerged',
  'stashBranch',
  'continue',
  'abort',
  'undo',
])
export { limits }

const NAMESPACE = 'refs/nova/undo'
const HEADS = 'refs/heads/'
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** Where HEAD and the local branches pointed at one moment. */
type Snapshot = {
  /** Branch name -> commit. */
  heads: Map<string, string>
  /** `refs/heads/x` when attached, the commit when detached. */
  head: string
  /** The commit HEAD is at; '' before the first commit. */
  headCommit: string
  /** Short names of the branches another working tree has checked out. */
  elsewhere: Set<string>
}
/** What an entry stores in its commit message. Branch names are short names; `HEAD` is display only. */
type Stored = {
  v: 1
  op: string
  time: number
  refs: { name: string; before: string; after: string }[]
  /** Only when what HEAD names changed (a switch, or a move while detached). */
  head?: { before: string; after: string }
  /** For an undo: the id of the entry it undid. */
  undoes?: string
  /** The upstream settings of the branches it deleted, which Git removes along with them. */
  tracking?: Tracking[]
}
/** One `branch.<name>.remote` or `branch.<name>.merge` setting. */
type Tracking = { name: string; key: 'remote' | 'merge'; value: string }
type Entry = Stored & { id: string }

/** Operations that can delete a local branch. */
const DELETING = new Set(['delete', 'deleteBranches', 'pruneMerged', 'undo'])

async function tracking(ctx: RepoCtx): Promise<Tracking[]> {
  const out = await ctx.git(['config', '--local', '-z', '--get-regexp', '^branch\\..*\\.(remote|merge)$'], { allowOne: true })
  return records(out).flatMap((r) => {
    // "branch.<name>.<key>", a newline, the value; the name keeps its case and may hold dots.
    const m = /^branch\.([^\n]+)\.(remote|merge)\n(.*)$/s.exec(r)
    return m ? [{ name: m[1], key: m[2] as Tracking['key'], value: m[3] }] : []
  })
}
/** Gives recreated branches their upstream back, unless they have one or its remote is gone. */
async function restoreTracking(ctx: RepoCtx, wanted: Tracking[]) {
  if (!wanted.length) return
  const has = new Set((await tracking(ctx)).map((t) => t.name))
  const remotes = new Set(['.', ...lines(await ctx.git(['remote']))])
  const gone = new Set(wanted.filter((t) => t.key === 'remote' && !remotes.has(t.value)).map((t) => t.name))
  for (const { name, key, value } of wanted)
    if (!has.has(name) && !gone.has(name)) await ctx.git(['config', '--local', '--add', `branch.${name}.${key}`, value])
}

const isBranchRef = (head: string) => head.startsWith(HEADS)
/** Whether two commits have the same files. */
async function sameTree(ctx: RepoCtx, a: string, b: string) {
  const trees = lines(await ctx.git(['rev-parse', `${a}^{tree}`, `${b}^{tree}`]))
  return trees[0] === trees[1]
}

async function snapshot(ctx: RepoCtx): Promise<Snapshot> {
  const [branches, symbolic, commit] = await Promise.all([
    localBranches(ctx),
    ctx.git(['symbolic-ref', '-q', 'HEAD'], { allowOne: true }),
    ctx.git(['rev-parse', '--verify', '-q', 'HEAD'], { allowOne: true }),
  ])
  const short = (ref: string) => ref.slice(HEADS.length)
  const heads = new Map(branches.map((b) => [short(b.ref), b.hash]))
  const elsewhere = new Set(branches.filter((b) => b.worktree && b.ref !== symbolic.trim()).map((b) => short(b.ref)))
  return { heads, elsewhere, head: symbolic.trim() || commit.trim(), headCommit: commit.trim() }
}

function diff(op: string, a: Snapshot, b: Snapshot, time: number, ignoreHead: boolean): Stored | undefined {
  const refs: Stored['refs'] = []
  for (const name of new Set([...a.heads.keys(), ...b.heads.keys()])) {
    const before = a.heads.get(name) ?? ''
    const after = b.heads.get(name) ?? ''
    if (before !== after) refs.push({ name, before, after })
  }
  const stored: Stored = { v: 1, op, time, refs }
  // A rebase detaches HEAD while it runs; that is not a move worth recording or undoing.
  if (a.head !== b.head && !ignoreHead) {
    stored.head = { before: a.head, after: b.head }
    refs.push({ name: 'HEAD', before: a.headCommit, after: b.headCommit })
  }
  return refs.length ? stored : undefined
}

async function write(ctx: RepoCtx, stored: Stored, parents: string[]) {
  const tree = (await ctx.git(['mktree'], { input: '' })).trim()
  await saveRecord(ctx, NAMESPACE, stored.time, JSON.stringify(stored), tree, parents)
}

/** Runs a write and records the refs it moved (if any) as one entry. The write's own result is returned. */
export async function record<T>(ctx: RepoCtx, op: string, run: () => Promise<T>, undoes?: string): Promise<T> {
  let before: Snapshot | undefined
  let upstreams: Tracking[] = []
  let busyBefore = ''
  let note = ''
  try {
    ;[before, busyBefore, upstreams] = await Promise.all([snapshot(ctx), ctx.operation(), DELETING.has(op) ? tracking(ctx) : []])
  } catch (e) {
    note = reason(e)
  }
  let result: T | undefined
  let failure: { error: unknown } | undefined
  try {
    result = await run()
  } catch (error) {
    failure = { error }
  }
  if (before) {
    try {
      const time = Date.now()
      const [after, busyAfter] = await Promise.all([snapshot(ctx), ctx.operation()])
      // An operation that stopped half way (a rebase at a conflict) has moved nothing yet: no entry now. The entry
      // is written when `continue` finishes it, which is recorded like any other write.
      const stored = busyAfter ? undefined : diff(op, before, after, time, Boolean(busyBefore))
      if (stored) {
        if (undoes) stored.undoes = undoes
        const deleted = new Set(stored.refs.filter((r) => r.name !== 'HEAD' && !r.after).map((r) => r.name))
        const lost = upstreams.filter((t) => deleted.has(t.name))
        if (lost.length) stored.tracking = lost
        const parents = [
          ...stored.refs.filter((r) => r.name !== 'HEAD').map((r) => r.before),
          ...(stored.head ? [before.headCommit] : []),
        ].filter(Boolean)
        await write(ctx, stored, parents)
        await pruneRecords(ctx, NAMESPACE, time).catch(() => undefined)
      }
    } catch (e) {
      note = reason(e)
    }
  }
  if (failure) throw failure.error
  if (note && typeof result === 'string') return `${result}\n${unlogged(note)}` as T
  return result as T
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]

function parse(refname: string, text: string): Entry | undefined {
  const id = refname.slice(NAMESPACE.length + 1)
  if (!isId(id)) return undefined
  try {
    const s = JSON.parse(text.trim()) as Stored
    const value = (v: unknown) => typeof v === 'string' && (v === '' || HASH.test(v))
    const headValue = (v: unknown) => typeof v === 'string' && (isBranchRef(v) || HASH.test(v))
    if (
      s.v !== 1 ||
      typeof s.op !== 'string' ||
      typeof s.time !== 'number' ||
      !Array.isArray(s.refs) ||
      !s.refs.every((r) => typeof r?.name === 'string' && value(r.before) && value(r.after)) ||
      (s.head && !(headValue(s.head.before) && headValue(s.head.after))) ||
      (s.undoes !== undefined && !(typeof s.undoes === 'string' && isId(s.undoes))) ||
      (s.tracking !== undefined &&
        !(
          Array.isArray(s.tracking) &&
          s.tracking.every((t) => typeof t?.name === 'string' && (t.key === 'remote' || t.key === 'merge') && typeof t.value === 'string')
        ))
    )
      return undefined
    return { ...s, id }
  } catch {
    return undefined
  }
}

const entries = (ctx: RepoCtx) => readRecords(ctx, NAMESPACE, (id, text) => parse(`${NAMESPACE}/${id}`, text))

/** What `undo` checks against: the refs now, whether an operation is running, whether tracked files are clean. */
type Now = { cur: Snapshot; operation: string; dirty: () => Promise<boolean> }
async function now(ctx: RepoCtx): Promise<Now> {
  const [cur, operation] = await Promise.all([snapshot(ctx), ctx.operation()])
  let dirty: Promise<boolean> | undefined
  return {
    cur,
    operation,
    dirty: () =>
      (dirty ??= ctx.git(['status', '--porcelain', '--untracked-files=no']).then((out) => out.trim() !== '')),
  }
}

/** Why `entry` cannot be undone now, or undefined. */
async function refusal(ctx: RepoCtx, entry: Entry, at: Now): Promise<string | undefined> {
  if (at.operation) return '有进行中的合并、变基或拣选，请先完成或中止后再撤销'
  const branches = entry.refs.filter((r) => r.name !== 'HEAD')
  for (const r of branches) {
    try {
      checkName(r.name)
    } catch {
      return '这条记录中的分支名无效'
    }
    if ((at.cur.heads.get(r.name) ?? '') !== r.after) return `之后又有改动：分支 ${r.name} 已不在这次操作后的位置`
    // A branch must not move under another working tree: its files and index would no longer match it.
    if (at.cur.elsewhere.has(r.name)) return `分支 ${r.name} 正在其他工作树中检出，请到那个工作树撤销`
  }
  if (entry.head && at.cur.head !== entry.head.after) return '之后又有改动：当前检出的分支或提交已变化'
  // The branch to go back to may be one this very entry deleted; undoing recreates it before switching.
  const target = entry.head?.before
  if (target && isBranchRef(target) && !at.cur.heads.has(target.slice(HEADS.length)) && !entry.refs.some((r) => r.name === target.slice(HEADS.length) && r.before))
    return `分支 ${target.slice(HEADS.length)} 已不存在，无法切回`
  // Undoing discards the commits the operation added; pushed ones must stay.
  for (const r of branches) {
    if (!r.before || !r.after) continue
    const count = async (extra: string[]) =>
      Number((await ctx.git(['rev-list', '--count', r.after, '--not', r.before, ...extra, '--'])).trim())
    const [unpushed, added] = await Promise.all([count(['--remotes']), count([])])
    if (unpushed < added) return `分支 ${r.name} 上有已推送到远程的提交，不能撤销`
  }
  const landing = entry.head ? entry.head.before : at.cur.head
  let needsClean = Boolean(entry.head && !isBranchRef(entry.head.before))
  if (!needsClean && isBranchRef(landing)) {
    const r = branches.find((b) => b.name === landing.slice(HEADS.length))
    if (r?.before && r.after && r.before !== r.after) needsClean = !(await sameTree(ctx, r.before, r.after))
  }
  if (needsClean && (await at.dirty())) return '工作区有未提交的已跟踪文件更改，请先提交或储藏后再撤销'
  return undefined
}

/**
 * Which entry a step back (undo) and a step forward (redo) take, like an editor's two stacks: an operation is pushed on
 * the undo stack and empties the redo stack; undoing the top of the undo stack moves that undo onto the redo stack;
 * undoing the top of the redo stack (a redo) puts it back on the undo stack. Undoing any other entry counts as an
 * ordinary operation.
 */
export function steps(newestFirst: readonly { id: string; undoes?: string }[]): { back?: string; forward?: string } {
  const back: string[] = []
  const forward: string[] = []
  const known = new Set(newestFirst.map((e) => e.id))
  for (const e of [...newestFirst].reverse()) {
    // An undo of a pruned entry belongs to a part of the history that is gone: it is no step either way.
    if (e.undoes && !known.has(e.undoes)) continue
    if (e.undoes && back.at(-1) === e.undoes) {
      back.pop()
      forward.push(e.id)
    } else if (e.undoes && forward.at(-1) === e.undoes) {
      forward.pop()
      back.push(e.id)
    } else {
      back.push(e.id)
      forward.length = 0
    }
  }
  return { back: back.at(-1), forward: forward.at(-1) }
}

export async function undoLog(ctx: RepoCtx): Promise<UndoEntry[]> {
  const [list, at] = await Promise.all([entries(ctx), now(ctx)])
  const { back, forward } = steps(list)
  // Each entry is checked on its own; the dirty check is shared and read at most once.
  const reasons = await Promise.all(list.map((e) => refusal(ctx, e, at)))
  return list.map((e, i): UndoEntry => {
    const why = reasons[i]
    return {
      id: e.id,
      op: e.op,
      time: e.time,
      refs: e.refs,
      undoable: !why,
      ...(why && { reason: why }),
      ...(e.id === back && { step: 'undo' as const }),
      ...(e.id === forward && { step: 'redo' as const }),
    }
  })
}

export async function undo(ctx: RepoCtx, id: string): Promise<string> {
  if (!isId(id)) throw new Error('无效的记录编号')
  const entry = (await entries(ctx)).find((e) => e.id === id)
  if (!entry) throw new Error('找不到这条操作记录，可能已被清理')
  const at = await now(ctx)
  const why = await refusal(ctx, entry, at)
  if (why) throw new Error(why)

  const recreate = entry.head && isBranchRef(entry.head.before) ? entry.head.before.slice(HEADS.length) : ''
  const restored = entry.refs.find((r) => r.name === recreate && r.before && !r.after)
  if (restored) await updateRefs(ctx, [{ ref: HEADS + restored.name, from: '', to: restored.before }], `nova: undo ${entry.op}`)
  if (entry.head) {
    const to = entry.head.before
    await ctx.git(isBranchRef(to) ? ['switch', to.slice(HEADS.length)] : ['switch', '--detach', to])
  }
  try {
    const current = isBranchRef(entry.head?.before ?? at.cur.head) ? (entry.head?.before ?? at.cur.head).slice(HEADS.length) : ''
    const others: { ref: string; from: string; to: string }[] = []
    for (const r of entry.refs) {
      if (r.name === 'HEAD' || r === restored) continue
      const move = { ref: HEADS + r.name, from: r.after, to: r.before }
      if (r.name !== current || !r.before || !r.after) {
        others.push(move)
        continue
      }
      // Same files: only the branch moves. Otherwise reset --keep, which refuses to overwrite local changes.
      if (await sameTree(ctx, r.before, r.after)) others.push(move)
      else await ctx.git(['reset', '--keep', r.before])
    }
    if (others.length) await updateRefs(ctx, others, `nova: undo ${entry.op}`)
  } catch (e) {
    // Best effort: go back to where HEAD was so a failed undo leaves things as they were.
    if (entry.head)
      await ctx
        .git(isBranchRef(entry.head.after) ? ['switch', entry.head.after.slice(HEADS.length)] : ['switch', '--detach', entry.head.after])
        .catch(() => undefined)
    throw e
  }
  const branches = entry.refs.filter((r) => r.name !== 'HEAD')
  // Like `git branch -d`: settings left behind would go to the next branch of that name.
  for (const r of branches)
    if (!r.before) await ctx.git(['config', '--local', '--remove-section', `branch.${r.name}`]).catch(() => undefined)
  const recreated = new Set(branches.filter((r) => !r.after).map((r) => r.name))
  await restoreTracking(ctx, (entry.tracking ?? []).filter((t) => recreated.has(t.name))).catch((e: unknown) => {
    throw new Error(`分支已恢复，但没能恢复它的上游设置，请重新设置上游。\n${reason(e)}`)
  })
  return `已撤销：${entry.op}`
}

export async function undoClear(ctx: RepoCtx): Promise<string> {
  await dropRecords(ctx, NAMESPACE)
  return '已清空操作记录'
}
