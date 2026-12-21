import type { Status } from '../../shared/ipc'
import type { Options } from './runner'

/**
 * What a Git module gets from `Git.execute` for one call in one repository. Every Git call goes through `git`
 * (argument array, never a shell); `write` is the same for writes and returns trimmed, redacted output.
 */
export type RepoCtx = {
  /** The working tree the call runs in. */
  cwd: string
  /** Aborted when the user cancels; long loops should check it. */
  signal: AbortSignal
  git: (args: string[], opts?: Options) => Promise<string>
  write: (args: string[], opts?: Options) => Promise<string>
  /** Porcelain status: branch, HEAD, upstream, changes (no branch, tag or remote lists). */
  state: () => Promise<Status>
  hasHead: () => Promise<boolean>
  /** The merge, rebase, cherry-pick or revert in progress, or ''. */
  operation: () => Promise<Status['operation']>
  /** The one branch, remote branch or tag a name means, as a full ref; a full hash names itself; HEAD stays HEAD. */
  ref: (name: string) => Promise<string>
  isCommit: (hash: string) => Promise<boolean>
  /** The commits of a range such as "a..HEAD", and whether none of them is on any remote. */
  unpushedRange: (range: string) => Promise<{ count: number; unpushed: boolean }>
  /** Git's version as [major, minor]. */
  version: () => Promise<[number, number]>
}

/** Not written yet: thrown by the stubs of modules still being built. */
export const todo = (what: string): Promise<never> => Promise.reject(new Error(`尚未实现：${what}`))
