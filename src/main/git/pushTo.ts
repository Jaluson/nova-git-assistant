/* eslint-disable @typescript-eslint/no-unused-vars -- stub parameters; the owner removes this line with the stubs */
// Owner: M3. Pushing a branch only up to one of its commits.
import type { Command } from '../../shared/ipc'
import { todo, type RepoCtx } from './context'

export const pushTo = (_ctx: RepoCtx, _c: Extract<Command, { op: 'pushTo' }>): Promise<string> => todo('pushTo')
