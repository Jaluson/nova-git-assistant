// Owner: M2. Rewrites of the current branch's unpushed commits: reword, squash, fixup, drop, reorder, split.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Command, RewriteAction, RewritePlan, RewritePreview, Status } from '../../shared/ipc'
import { REWRITE_STOPPED } from '../../shared/results'
import type { RepoCtx } from './context'
import { withTemp } from './files'
import { canReplay, commitTree, localBranches, mergeTrees, treeOf, updateRefs, wantsSignature } from './plumbing'
import { checkPath, lines, records } from './shared'

type Of<K extends Command['op']> = Extract<Command, { op: K }>
type Step = RewritePlan['steps'][number]

const MAX_COMMITS = 300
const NOT_ON_BRANCH = '请先切换到本地分支'
const BUSY = '请先完成或中止进行中的合并、变基、拣选或还原'
const STALE = '当前分支已变化，请刷新后重试'

/** What the editor script does: copies the prepared todo over the one Git hands it. Fixed text, no input. */
const EDITOR_SCRIPT =
  "const fs = require('node:fs')\nfs.writeFileSync(process.argv[2], fs.readFileSync(process.env.NOVA_TODO_FILE))\n"

const firstLine = (message: string) => message.split('\n', 1)[0]!.trim()
/** Git keeps a message with one trailing newline. */
const tidy = (message: string) => message.replace(/\s+$/, '')

type Old = { hash: string; parent: string; message: string }
/** One new commit: its leading old commit and the ones folded into it, in plan order, with the message it ends with. */
type Group = {
  lead: Step & { index: number }
  members: (Step & { index: number })[]
  action: 'pick' | 'reword'
  /** Message after the lead (reword applied) and after each member (squash applied): `messages[0]` is the lead's. */
  messages: string[]
}
type Plan = {
  state: Status
  range: Map<string, Old>
  groups: Group[]
  /** Where each old commit ends up: a group index, or -1 for the base (a dropped commit before any kept one). */
  target: Map<string, number>
}

/** The commits of `base..head` (oldest first) once it is known that they may be rewritten. */
async function checkedRange(ctx: RepoCtx, base: string, head: string): Promise<Map<string, Old>> {
  if (!(await ctx.isCommit(base))) throw new Error('找不到该提交')
  if ((await ctx.git(['merge-base', base, head], { allowOne: true })).trim() !== base)
    throw new Error('起点不在当前分支上')
  const range = `${base}..${head}`
  // --parents shows a merge as a line with more than one parent.
  const listed = lines(await ctx.git(['rev-list', '--reverse', '--topo-order', '--parents', range, '--']))
  if (!listed.length) throw new Error('没有可整理的提交')
  if (listed.length > MAX_COMMITS) throw new Error('要整理的提交超过 300 个')
  if (listed.some((l) => l.split(' ').length > 2)) throw new Error('范围内有合并提交，不能整理')
  // Commits a remote has are never rewritten.
  if (!(await ctx.unpushedRange(range)).unpushed) throw new Error('要整理的提交中有已推送到远程的，不能整理')
  const log = records(await ctx.git(['log', '-z', '--reverse', '--topo-order', '--format=%H%x00%B', range, '--']))
  const messages = new Map<string, string>()
  for (let i = 0; i + 2 <= log.length; i += 2) messages.set(log[i]!, log[i + 1]!)
  const map = new Map<string, Old>()
  for (const l of listed) {
    const [hash, parent] = l.split(' ') as [string, string]
    map.set(hash, { hash, parent, message: messages.get(hash) ?? '' })
  }
  return map
}

/** Checks the plan against the repository and works out the new commits (without making any). */
async function inspect(ctx: RepoCtx, plan: RewritePlan): Promise<Plan> {
  const state = await ctx.state()
  if (state.detached || !state.branch) throw new Error(NOT_ON_BRANCH)
  if (!state.head || state.head !== plan.head) throw new Error(STALE)
  if (await ctx.operation()) throw new Error(BUSY)
  const range = await checkedRange(ctx, plan.base, plan.head)
  const seen = new Set<string>()
  for (const step of plan.steps) {
    if (!range.has(step.hash) || seen.has(step.hash)) throw new Error('整理计划与当前提交不一致，请刷新后重试')
    seen.add(step.hash)
  }
  if (seen.size !== range.size) throw new Error('整理计划没有覆盖范围内的全部提交')

  const groups: Group[] = []
  const target = new Map<string, number>()
  plan.steps.forEach((s, index) => {
    const step = { ...s, index }
    const old = range.get(step.hash)!
    if (step.action === 'drop') {
      target.set(step.hash, groups.length - 1)
      return
    }
    if (step.action === 'pick' || step.action === 'reword') {
      if (step.action === 'reword' && !step.message?.trim()) throw new Error('改说明需要填写新的说明')
      const message = step.action === 'reword' ? tidy(step.message!) : tidy(old.message)
      groups.push({ lead: step, members: [], action: step.action, messages: [message] })
    } else {
      const group = groups.at(-1)
      if (!group) throw new Error('第一个保留的提交不能是合并或并入，前面没有可并入的提交')
      const last = group.messages.at(-1)!
      // A squash takes the message the user wrote, else both messages one after the other; a fixup keeps the target's.
      const next =
        step.action === 'fixup' ? last : step.message?.trim() ? tidy(step.message) : `${last}\n\n${tidy(old.message)}`
      group.members.push(step)
      group.messages.push(next)
    }
    target.set(step.hash, groups.length - 1)
  })
  return { state, range, groups, target }
}

type Built = { ok: true; commits: string[]; tip: string } | { ok: false; conflicts: { path: string; step: number }[] }

/** Replays the groups on `base` in the object store. Stops at the first conflict, as a rebase would. */
async function replay(
  ctx: RepoCtx,
  base: string,
  groups: Group[],
  range: ReadonlyMap<string, Old>,
  /** Off for a preview, which must not ask for a passphrase. */
  sign = false,
): Promise<Built> {
  let tip = base
  const commits: string[] = []
  for (const group of groups) {
    const parent = tip
    // A commit nothing changes before or in is kept as it is, as a rebase keeps it: same hash.
    if (group.action === 'pick' && !group.members.length && range.get(group.lead.hash)!.parent === parent) {
      tip = group.lead.hash
      commits.push(tip)
      continue
    }
    for (const [i, step] of [group.lead, ...group.members].entries()) {
      ctx.signal.throwIfAborted()
      // The range already knows each commit's parent: no rev-parse per step.
      const result = await mergeTrees(ctx, tip, step.hash, range.get(step.hash)!.parent)
      if (!result.ok) return { ok: false, conflicts: result.conflicts.map((path) => ({ path, step: step.index })) }
      tip = await commitTree(ctx, result.tree, [parent], group.lead.hash, group.messages[i], sign)
    }
    commits.push(tip)
  }
  return { ok: true, commits, tip }
}

const previewCommits = (groups: Group[]) =>
  groups.map((g) => ({
    from: [g.lead.hash, ...g.members.map((m) => m.hash)],
    subject: firstLine(g.messages.at(-1)!),
    action: g.action as RewriteAction,
  }))

export async function rewritePreview(ctx: RepoCtx, plan: RewritePlan): Promise<RewritePreview> {
  const { groups, range } = await inspect(ctx, plan)
  const commits = previewCommits(groups)
  if (!(await canReplay(ctx)))
    return { commits, sameTree: false, path: 'rebase', prediction: { available: false, clean: true, conflicts: [] } }
  const built = await replay(ctx, plan.base, groups, range)
  if (!built.ok)
    return {
      commits,
      sameTree: false,
      path: 'rebase',
      prediction: { available: true, clean: false, conflicts: built.conflicts },
    }
  const [after, before] = await Promise.all([treeOf(ctx, built.tip), treeOf(ctx, plan.head)])
  return {
    commits,
    sameTree: after === before,
    path: 'memory',
    prediction: { available: true, clean: true, conflicts: [] },
  }
}

/** Local branches other than the current one: those at a commit in `moving` can follow; those checked out elsewhere cannot. */
async function otherBranches(ctx: RepoCtx, current: string, moving: ReadonlySet<string>) {
  const follow: { ref: string; hash: string }[] = []
  let kept = 0
  for (const { ref, hash, worktree } of await localBranches(ctx)) {
    if (ref === `refs/heads/${current}` || !moving.has(hash)) continue
    // A branch another working tree has checked out must not move under it.
    if (worktree) kept++
    else follow.push({ ref, hash })
  }
  return { follow, kept }
}

const done = (kept: number, n: number) =>
  kept ? `已整理 ${n} 个提交；${kept} 个在其他工作树检出的分支未移动` : `已整理 ${n} 个提交`

const trackedChanges = (state: Status) => state.changes.some((f) => f.x !== '?')

/**
 * Checks again, right before the branch moves, that HEAD is still where the plan started: replaying takes a while, and
 * a commit made meanwhile (another tool, a terminal) would otherwise drop off the branch.
 */
async function stillAt(ctx: RepoCtx, head: string) {
  if ((await ctx.git(['rev-parse', '--verify', '-q', 'HEAD'], { allowOne: true })).trim() !== head) throw new Error(STALE)
}

export async function rewrite(ctx: RepoCtx, plan: RewritePlan): Promise<string> {
  const checked = await inspect(ctx, plan)
  const { state, groups } = checked
  const built = (await canReplay(ctx))
    ? await replay(ctx, plan.base, groups, checked.range, await wantsSignature(ctx))
    : undefined
  if (!built?.ok) return viaRebase(ctx, plan, checked)

  const [after, before] = await Promise.all([treeOf(ctx, built.tip), treeOf(ctx, plan.head)])
  const current = `refs/heads/${state.branch}`
  const result = (group: number) => (group < 0 ? plan.base : built.commits[group]!)
  const moves = await otherBranches(ctx, state.branch, new Set(checked.target.keys()))
  const others = moves.follow.map((b) => ({ ref: b.ref, from: b.hash, to: result(checked.target.get(b.hash)!) }))
  if (after === before) {
    // The files are the same: only refs move, the working tree and the index stay as they are.
    await updateRefs(ctx, [{ ref: current, from: plan.head, to: built.tip }, ...others], 'nova: rewrite')
  } else {
    if (trackedChanges(state)) throw new Error('整理会改变文件内容，请先提交或储藏已跟踪文件的更改')
    await stillAt(ctx, plan.head)
    // --keep refuses, before touching anything, when a local change would be overwritten.
    await ctx.git(['reset', '--keep', built.tip, '--'], { env: { GIT_REFLOG_ACTION: 'nova rewrite' } })
    await updateRefs(ctx, others, 'nova: rewrite')
  }
  return done(moves.kept, plan.steps.length)
}

/** Quotes a path for the shell Git runs an editor with; only plain characters are allowed. */
function shellPath(path: string): string {
  const slashed = path.replace(/\\/g, '/')
  if (!/^[\p{L}\p{N}_ .:/+@,=()~-]+$/u.test(slashed)) throw new Error('临时目录路径含有特殊字符，无法整理')
  return `"${slashed}"`
}

/**
 * The fallback: a real `rebase -i` that stops at a conflict. Rewords and squashes are made as commits in the
 * object store first (same tree and parent as the original, new message), so the todo has only `pick` and
 * `fixup -C` and no editor ever opens.
 */
async function viaRebase(ctx: RepoCtx, plan: RewritePlan, checked: Plan): Promise<string> {
  const { state, groups, range } = checked
  if (trackedChanges(state)) throw new Error('整理需要重放提交，请先提交或储藏已跟踪文件的更改')
  const [major, minor] = await ctx.version()
  const updateRefsOk = major > 2 || (major === 2 && minor >= 38)
  const moves = updateRefsOk ? await otherBranches(ctx, state.branch, new Set(range.keys())) : { follow: [], kept: 0 }
  const refsAt = new Map<string, string[]>()
  for (const b of moves.follow) refsAt.set(b.hash, [...(refsAt.get(b.hash) ?? []), b.ref])

  // Same tree and parent as the original, so a pick of it makes the same change under another message. The rebase
  // may keep it as it is, so it is signed here already.
  let sign: boolean | undefined
  const withMessage = async (hash: string, message: string) => {
    const old = range.get(hash)!
    sign ??= await wantsSignature(ctx)
    return commitTree(ctx, await treeOf(ctx, hash), [old.parent], hash, message, sign)
  }
  const todo: string[] = []
  const updatesAfter = (hashes: string[]) => {
    for (const h of hashes) for (const ref of refsAt.get(h) ?? []) todo.push(`update-ref ${ref}`)
  }
  // Branches at a dropped commit that precedes every kept one stay with the base: they come first.
  updatesAfter([...checked.target].filter(([, g]) => g < 0).map(([h]) => h))
  for (const [gi, group] of groups.entries()) {
    const lead = group.action === 'reword' ? await withMessage(group.lead.hash, group.messages[0]!) : group.lead.hash
    todo.push(`pick ${lead}`)
    for (const [i, member] of group.members.entries()) {
      if (member.action === 'squash') todo.push(`fixup -C ${await withMessage(member.hash, group.messages[i + 1]!)}`)
      else todo.push(`fixup ${member.hash}`)
    }
    updatesAfter([...checked.target].filter(([, g]) => g === gi).map(([h]) => h))
  }
  if (!todo.some((l) => l.startsWith('pick '))) todo.unshift('noop')

  const stopped = await withTemp(async (dir) => {
    const script = join(dir, 'todo-editor.cjs')
    const todoFile = join(dir, 'todo.txt')
    await writeFile(script, EDITOR_SCRIPT)
    await writeFile(todoFile, todo.join('\n') + '\n')
    // Electron runs the script as plain Node with ELECTRON_RUN_AS_NODE; under Node itself the variable is harmless.
    const editor = `${shellPath(process.execPath)} ${shellPath(script)}`
    await stillAt(ctx, plan.head)
    try {
      await ctx.git(
        [
          '-c',
          'rebase.missingCommitsCheck=ignore',
          'rebase',
          '-i',
          ...(updateRefsOk ? ['--update-refs'] : []),
          '--empty=keep',
          '--no-autostash',
          plan.base,
        ],
        { env: { GIT_SEQUENCE_EDITOR: editor, GIT_EDITOR: ':', NOVA_TODO_FILE: todoFile, ELECTRON_RUN_AS_NODE: '1' } },
      )
    } catch (e) {
      // A conflict leaves the rebase stopped half way: the usual continue and abort take it from here.
      if ((await ctx.operation()) === 'rebase')
        return REWRITE_STOPPED
      throw e
    }
  })
  if (stopped) return stopped
  return done(moves.kept, plan.steps.length)
}

/** The files a commit changes, each path once (a rename is a delete and an add), with the entry the commit has for it. */
async function changedFiles(ctx: RepoCtx, parent: string, hash: string) {
  const raw = records(await ctx.git(['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-ext-diff', parent, hash, '--']))
  const files = new Map<string, { mode: string; sha: string }>()
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, newMode, , newSha] = raw[i]!.slice(1).split(' ') as [string, string, string, string]
    files.set(raw[i + 1]!, { mode: newMode, sha: newSha })
  }
  const renamed = new Map<string, string>()
  const pairs = records(await ctx.git(['diff-tree', '-r', '-z', '--raw', '-M', '--no-ext-diff', parent, hash, '--']))
  for (let i = 0; i < pairs.length; i++) {
    const status = pairs[i]!.split(' ').at(-1)![0]
    if (status === 'R') {
      renamed.set(pairs[i + 2]!, pairs[i + 1]!)
      i += 2
    } else i += 1
  }
  return { files, renamed }
}

export async function splitCommit(ctx: RepoCtx, c: Of<'splitCommit'>): Promise<string> {
  const state = await ctx.state()
  if (state.detached || !state.branch) throw new Error(NOT_ON_BRANCH)
  if (!state.head || state.head !== c.head) throw new Error(STALE)
  if (await ctx.operation()) throw new Error(BUSY)
  if (!(await ctx.isCommit(c.hash))) throw new Error('找不到该提交')
  if ((await ctx.git(['merge-base', c.hash, c.head], { allowOne: true })).trim() !== c.hash)
    throw new Error('只能拆分当前分支上的提交')
  const [, ...parents] = (await ctx.git(['rev-list', '--parents', '-n', '1', c.hash, '--'])).trim().split(' ')
  if (!parents.length) throw new Error('首个提交无法拆分')
  if (parents.length > 1) throw new Error('合并提交不能拆分')
  const parent = parents[0]!
  const after = lines(await ctx.git(['rev-list', '--reverse', '--topo-order', '--parents', `${c.hash}..${c.head}`, '--']))
  if (after.length >= MAX_COMMITS) throw new Error('要整理的提交超过 300 个')
  if (after.some((l) => l.split(' ').length > 2)) throw new Error('这个提交之后有合并提交，不能拆分')
  if (!(await ctx.unpushedRange(`${parent}..${c.head}`)).unpushed) throw new Error('要整理的提交中有已推送到远程的，不能整理')

  // Every file of the commit goes to exactly one group. A rename can be named by its new path alone: the old
  // path then goes with it.
  const { files, renamed } = await changedFiles(ctx, parent, c.hash)
  const listed = new Set(c.groups.flatMap((g) => g.files))
  const assigned = new Map<string, number>()
  for (const [gi, group] of c.groups.entries()) {
    if (!group.message.trim()) throw new Error('每组都需要填写说明')
    for (const file of group.files) {
      checkPath(file)
      if (!files.has(file)) throw new Error('有文件不在这个提交中，请刷新后重试')
      if (assigned.has(file)) throw new Error('每个文件只能分到一组')
      assigned.set(file, gi)
      const old = renamed.get(file)
      if (old && !listed.has(old) && files.has(old)) assigned.set(old, gi)
    }
  }
  if (assigned.size !== files.size) throw new Error('拆分的分组没有覆盖该提交改动的全部文件')

  return withTemp(async (dir) => {
    const env = { GIT_INDEX_FILE: join(dir, 'index') }
    await ctx.git(['read-tree', parent], { env })
    const sign = await wantsSignature(ctx)
    let tip = parent
    for (const [gi, group] of c.groups.entries()) {
      const entries = [...assigned].filter(([, g]) => g === gi).map(([path]) => ({ path, ...files.get(path)! }))
      // Removals first, so a file turned into a folder (or back) in one group does not clash.
      entries.sort((a, b) => Number(/^0+$/.test(b.mode)) - Number(/^0+$/.test(a.mode)))
      await ctx.git(['update-index', '--replace', '-z', '--index-info'], {
        env,
        input: entries.map((e) => `${e.mode} ${e.sha}\t${e.path}\0`).join(''),
      })
      const tree = (await ctx.git(['write-tree'], { env })).trim()
      tip = await commitTree(ctx, tree, [tip], c.hash, tidy(group.message), sign)
    }
    // All groups together make the original commit: the same files, so later commits replay unchanged.
    if ((await treeOf(ctx, tip)) !== (await treeOf(ctx, c.hash))) throw new Error('拆分结果与原提交不一致，没有做任何改动')
    const mapped = new Map<string, string>([[c.hash, tip]])
    for (const l of after) {
      const [old] = l.split(' ') as [string]
      tip = await commitTree(ctx, await treeOf(ctx, old), [tip], old, undefined, sign)
      mapped.set(old, tip)
    }
    const moves = await otherBranches(ctx, state.branch, new Set(mapped.keys()))
    await updateRefs(
      ctx,
      [
        { ref: `refs/heads/${state.branch}`, from: c.head, to: tip },
        ...moves.follow.map((b) => ({ ref: b.ref, from: b.hash, to: mapped.get(b.hash)! })),
      ],
      'nova: split commit',
    )
    return moves.kept
      ? `已把提交拆成 ${c.groups.length} 个；${moves.kept} 个在其他工作树检出的分支未移动`
      : `已把提交拆成 ${c.groups.length} 个`
  })
}
