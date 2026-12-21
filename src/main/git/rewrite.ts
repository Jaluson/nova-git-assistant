/* eslint-disable @typescript-eslint/no-unused-vars -- stub parameters; the owner removes this line with the stubs */
// Owner: M2. Rewrites of the current branch's unpushed commits: reword, squash, fixup, drop, reorder, split.
import type { Command, RewritePlan, RewritePreview } from '../../shared/ipc'
import { todo, type RepoCtx } from './context'

type Of<K extends Command['op']> = Extract<Command, { op: K }>

export const rewritePreview = (_ctx: RepoCtx, _plan: RewritePlan): Promise<RewritePreview> => todo('rewritePreview')
export const rewrite = (_ctx: RepoCtx, _plan: RewritePlan): Promise<string> => todo('rewrite')
export const splitCommit = (_ctx: RepoCtx, _c: Of<'splitCommit'>): Promise<string> => todo('splitCommit')
