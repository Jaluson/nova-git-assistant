// Owner: M3. Conflict prediction in the object store, before an operation runs. Never touches a ref or the working tree.
import type { Command, Prediction } from '../../shared/ipc'
import type { RepoCtx } from './context'
import * as plumbing from './plumbing'
import { rewritePreview } from './rewrite'
import { lines } from './shared'

const verdict = (result: plumbing.TreeResult, step?: number): Prediction =>
  result.ok
    ? { available: true, clean: true, conflicts: [] }
    : {
        available: true,
        clean: false,
        conflicts: result.conflicts.map((path) => ({ path, ...(step !== undefined && { step }) })),
      }

const commitOf = async (ctx: RepoCtx, name: string) => (await ctx.git(['rev-parse', '--verify', `${await ctx.ref(name)}^{commit}`])).trim()

/** Replays the commits of `base..HEAD` one by one on `onto`, stopping at the first that conflicts (as a rebase does). */
async function replay(ctx: RepoCtx, onto: string): Promise<Prediction> {
  const base = (await ctx.git(['merge-base', onto, 'HEAD'], { allowOne: true })).trim()
  const range = base ? [`${base}..HEAD`] : ['HEAD']
  const todo = lines(await ctx.git(['rev-list', '--reverse', '--topo-order', '--no-merges', ...range, '--']))
  let tip = onto
  for (const [step, hash] of todo.entries()) {
    const result = await plumbing.pickTree(ctx, tip, hash)
    if (!result.ok) return verdict(result, step)
    tip = await plumbing.commitTree(ctx, result.tree, [tip], hash)
  }
  return { available: true, clean: true, conflicts: [] }
}

export async function predict(ctx: RepoCtx, what: Extract<Command, { op: 'predict' }>['what']): Promise<Prediction> {
  if (!(await plumbing.canReplay(ctx)) || !(await ctx.hasHead())) return { available: false, clean: true, conflicts: [] }
  switch (what.kind) {
    case 'cherryPick':
      return verdict(await plumbing.pickTree(ctx, 'HEAD', what.hash, what.mainline))
    case 'revert':
      return verdict(await plumbing.revertTree(ctx, 'HEAD', what.hash, what.mainline))
    case 'merge':
      return verdict(await plumbing.mergeTrees(ctx, 'HEAD', await commitOf(ctx, what.name)))
    case 'rebase':
      return replay(ctx, await commitOf(ctx, what.onto))
    case 'rewrite':
      return (await rewritePreview(ctx, what.plan)).prediction
  }
}
