/* eslint-disable @typescript-eslint/no-unused-vars -- stub parameters; the owner removes this line with the stubs */
// Owner: M2. Object-store operations: replaying commits with merge-tree, making commits, moving refs atomically.
import { todo, type RepoCtx } from './context'

/** A tree a replay produced, or the files that conflict. */
export type TreeResult = { ok: true; tree: string } | { ok: false; conflicts: string[] }

/** Merge-tree and the `--merge-base` option need Git 2.40. */
export const canReplay = async (ctx: RepoCtx): Promise<boolean> => {
  const [major, minor] = await ctx.version()
  return major > 2 || (major === 2 && minor >= 40)
}
/** The tree of a commit. */
export const treeOf = (_ctx: RepoCtx, _commit: string): Promise<string> => todo('treeOf')
/** Three-way merge of `ours` and `theirs` (commits or trees) over `base` (default: their merge base). */
export const mergeTrees = (_ctx: RepoCtx, _ours: string, _theirs: string, _base?: string): Promise<TreeResult> =>
  todo('mergeTrees')
/** The change of `commit` (relative to parent `mainline`, default 1) applied on top of commit `onto`. */
export const pickTree = (_ctx: RepoCtx, _onto: string, _commit: string, _mainline?: number): Promise<TreeResult> =>
  todo('pickTree')
/** The change of `commit` taken back out of commit `onto`. */
export const revertTree = (_ctx: RepoCtx, _onto: string, _commit: string, _mainline?: number): Promise<TreeResult> =>
  todo('revertTree')
/**
 * A new commit with `tree` and `parents`, copying author name, email and date from `like`; its message is
 * `message` or that of `like`. The committer is the current identity.
 */
export const commitTree = (_ctx: RepoCtx, _tree: string, _parents: string[], _like: string, _message?: string): Promise<string> =>
  todo('commitTree')
/**
 * Moves refs in one transaction (`update-ref --stdin`): each only if it still points at `from` ('' = must not
 * exist); `to` '' deletes. All or nothing.
 */
export const updateRefs = (_ctx: RepoCtx, _updates: { ref: string; from: string; to: string }[], _reason: string): Promise<void> =>
  todo('updateRefs')
