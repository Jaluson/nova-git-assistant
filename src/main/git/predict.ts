/* eslint-disable @typescript-eslint/no-unused-vars -- stub parameters; the owner removes this line with the stubs */
// Owner: M3. Conflict prediction in the object store, before an operation runs.
import type { Command, Prediction } from '../../shared/ipc'
import { todo, type RepoCtx } from './context'

export const predict = (_ctx: RepoCtx, _what: Extract<Command, { op: 'predict' }>['what']): Promise<Prediction> => todo('predict')
