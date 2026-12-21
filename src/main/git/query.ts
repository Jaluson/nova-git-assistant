/* eslint-disable @typescript-eslint/no-unused-vars -- stub parameters; the owner removes this line with the stubs */
// Owner: M1. Read-only queries for the history: contains, file and line history, blame, commit ranges, range-diff.
import type { Blame, Command, CompareRange, Contains, FileCommit, LineHistoryEntry } from '../../shared/ipc'
import { todo, type RepoCtx } from './context'

type Of<K extends Command['op']> = Extract<Command, { op: K }>

/**
 * Which refs `history` walks before its other arguments: every branch, remote branch and tag unless only HEAD
 * (`current`) or chosen branches (`chosen`) are wanted; `hidden` branches are left out with --exclude.
 */
export function historyRefs(c: Of<'history'>, chosen: boolean): string[] {
  return c.current || chosen ? [] : ['--branches', '--remotes', '--tags']
}
/** `git log` arguments for the `history` command's query, author, scope, regex, case and first-parent fields. */
export function historyArgs(c: Of<'history'>): string[] {
  const args: string[] = []
  if (c.query || c.author) args.push('-i', '--fixed-strings')
  if (c.query) args.push(`--grep=${c.query}`)
  if (c.author) args.push(`--author=${c.author}`)
  return args
}
export const contains = (_ctx: RepoCtx, _c: Of<'contains'>): Promise<Contains> => todo('contains')
export const fileHistory = (_ctx: RepoCtx, _c: Of<'fileHistory'>): Promise<FileCommit[]> => todo('fileHistory')
export const lineHistory = (_ctx: RepoCtx, _c: Of<'lineHistory'>): Promise<LineHistoryEntry[]> => todo('lineHistory')
export const blame = (_ctx: RepoCtx, _c: Of<'blame'>): Promise<Blame> => todo('blame')
export const compareRange = (_ctx: RepoCtx, _c: Of<'compareRange'>): Promise<CompareRange> => todo('compareRange')
export const rangeFileDiff = (_ctx: RepoCtx, _c: Of<'rangeFileDiff'>): Promise<string> => todo('rangeFileDiff')
export const rangeDiff = (_ctx: RepoCtx, _c: Of<'rangeDiff'>): Promise<string> => todo('rangeDiff')
/** `%G?` and `%GS` of one commit, for `detail`. */
export const signature = (_ctx: RepoCtx, _hash: string): Promise<{ state: 'good' | 'bad' | 'unknown' | 'none'; signer: string }> =>
  todo('signature')
/** Writes the commit-graph file (with changed-path filters) when the speedups are switched on. */
export const writeCommitGraph = (_ctx: RepoCtx): Promise<void> => todo('writeCommitGraph')
