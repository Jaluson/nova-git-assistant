// Object-store operations: replaying commits with merge-tree, making commits, moving refs atomically.
import type { RepoCtx } from './context'
import { lines } from './shared'

/** The local branches: full ref, commit, and the working tree that has it checked out ('' when none has). */
export async function localBranches(ctx: RepoCtx): Promise<{ ref: string; hash: string; worktree: string }[]> {
  const out = await ctx.git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(worktreepath)', 'refs/heads'])
  return lines(out).map((line) => {
    const [ref, hash, worktree = ''] = line.split('\0') as [string, string, string?]
    return { ref, hash, worktree }
  })
}

/** A tree a replay produced, or the files that conflict. */
export type TreeResult = { ok: true; tree: string } | { ok: false; conflicts: string[] }

/** Merge-tree and the `--merge-base` option need Git 2.40. */
export const canReplay = async (ctx: RepoCtx): Promise<boolean> => {
  const [major, minor] = await ctx.version()
  return major > 2 || (major === 2 && minor >= 40)
}

/** The tree of a commit. */
export const treeOf = async (ctx: RepoCtx, commit: string): Promise<string> =>
  (await ctx.git(['rev-parse', '--verify', `${commit}^{tree}`])).trim()

/** The empty tree of this repository's hash format (no input: `mktree` writes it). */
const emptyTree = async (ctx: RepoCtx) => (await ctx.git(['mktree'], { input: '' })).trim()

/**
 * Three-way merge of `ours` and `theirs` (commits or trees) over `base` (default: their merge base). Exit
 * code 1 means conflicts: the first record is then still a tree (with conflict markers), the rest are paths.
 */
export async function mergeTrees(ctx: RepoCtx, ours: string, theirs: string, base?: string): Promise<TreeResult> {
  const out = await ctx.git(
    [
      'merge-tree',
      '--write-tree',
      '-z',
      '--name-only',
      '--no-messages',
      ...(base ? [`--merge-base=${base}`] : []),
      ours,
      theirs,
    ],
    { allowOne: true },
  )
  const [tree, ...rest] = out.split('\0')
  const conflicts = [...new Set(rest.filter(Boolean))]
  if (!/^[0-9a-f]{40,64}$/.test(tree ?? '')) throw new Error('无法计算合并结果')
  return conflicts.length ? { ok: false, conflicts } : { ok: true, tree }
}

/** The parent `mainline` (1-based) of a commit as a revision, or the empty tree for a root commit. */
async function parentOf(ctx: RepoCtx, commit: string, mainline: number): Promise<string> {
  const parent = (await ctx.git(['rev-parse', '--verify', '--quiet', `${commit}^${mainline}`], { allowOne: true })).trim()
  if (parent) return parent
  if (mainline === 1) return emptyTree(ctx)
  throw new Error('这个提交没有这个父提交')
}

/** The change of `commit` (relative to parent `mainline`, default 1) applied on top of commit `onto`. */
export async function pickTree(ctx: RepoCtx, onto: string, commit: string, mainline = 1): Promise<TreeResult> {
  return mergeTrees(ctx, onto, commit, await parentOf(ctx, commit, mainline))
}

/** The change of `commit` taken back out of commit `onto`. */
export async function revertTree(ctx: RepoCtx, onto: string, commit: string, mainline = 1): Promise<TreeResult> {
  return mergeTrees(ctx, onto, await parentOf(ctx, commit, mainline), commit)
}

/** Whether the repository asks for signed commits: `commit-tree`, unlike `commit`, signs only when told to. */
export const wantsSignature = async (ctx: RepoCtx): Promise<boolean> =>
  (await ctx.git(['config', '--type=bool', '--get', 'commit.gpgsign'], { allowOne: true })).trim() === 'true'

/**
 * A new commit with `tree` and `parents`, copying author name, email and date from `like`; its message is
 * `message` or that of `like`. The committer is the current identity. `sign`: see `wantsSignature`; only for
 * commits that become part of a branch.
 */
export async function commitTree(
  ctx: RepoCtx,
  tree: string,
  parents: string[],
  like: string,
  message?: string,
  sign = false,
): Promise<string> {
  // %ad with --date=raw is "<epoch> <tz>", which Git reads back exactly. Raw `git` output: the message must not be redacted.
  const info = await ctx.git(['show', '-s', '--date=raw', '--format=%an%x00%ae%x00%ad%x00%B', like, '--'])
  // `show` ends its output with a newline of its own, which is not part of the message.
  const [name, email, date, ...body] = info.replace(/\n$/, '').split('\0')
  const text = message ?? body.join('\0')
  const hash = await ctx.git(['commit-tree', ...(sign ? ['-S'] : []), tree, ...parents.flatMap((p) => ['-p', p]), '-F', '-'], {
    input: text.endsWith('\n') ? text : text + '\n',
    env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date },
  })
  return hash.trim()
}

/**
 * Moves refs in one transaction (`update-ref --stdin`): each only if it still points at `from` ('' = must not
 * exist); `to` '' deletes. All or nothing.
 */
export async function updateRefs(
  ctx: RepoCtx,
  updates: { ref: string; from: string; to: string }[],
  reason: string,
): Promise<void> {
  if (!updates.length) return
  const commands = ['start']
  for (const { ref, from, to } of updates) {
    if (/\p{Cc}/u.test(ref)) throw new Error('无效的分支或远程名称')
    if (!to) commands.push(`delete ${ref}\0${from}`)
    else if (!from) commands.push(`create ${ref}\0${to}`)
    else commands.push(`update ${ref}\0${to}\0${from}`)
  }
  commands.push('commit')
  // With -z every command ends with NUL, and its fields are NUL separated.
  await ctx.git(['update-ref', '-m', reason, '-z', '--stdin'], { input: commands.map((c) => c + '\0').join('') })
}
