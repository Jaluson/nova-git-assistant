/* eslint-disable @typescript-eslint/no-unused-vars -- stub parameters; the owner removes this line with the stubs */
// Owner: M3. The operation log under refs/nova/undo/ and undoing its entries.
import type { UndoEntry } from '../../shared/ipc'
import { todo, type RepoCtx } from './context'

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
/** How many entries to keep and for how many days; set by the main process from the preferences. */
export const limits = { keep: 50, days: 30 }
/** Runs a write and records the refs it moved (if any) as one entry. The write's own result is returned. */
export const record = <T>(ctx: RepoCtx, op: string, run: () => Promise<T>): Promise<T> => {
  void ctx
  void op
  return run()
}
export const undoLog = (_ctx: RepoCtx): Promise<UndoEntry[]> => todo('undoLog')
export const undo = (_ctx: RepoCtx, _id: string): Promise<string> => todo('undo')
export const undoClear = (_ctx: RepoCtx): Promise<string> => todo('undoClear')
