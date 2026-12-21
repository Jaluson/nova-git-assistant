// Owner: M3. Pushing a branch only up to one of its commits.
import type { Command } from '../../shared/ipc'
import type { RepoCtx } from './context'
import { checkName, lines } from './shared'

export async function pushTo(ctx: RepoCtx, c: Extract<Command, { op: 'pushTo' }>): Promise<string> {
  checkName(c.remote)
  checkName(c.branch)
  const tracking = `refs/remotes/${c.remote}/${c.branch}`
  const [remotes, known, seenOut] = await Promise.all([
    ctx.git(['remote']),
    ctx.isCommit(c.hash),
    ctx.git(['rev-parse', '--verify', '--quiet', tracking], { allowOne: true }),
  ])
  if (!lines(remotes).includes(c.remote)) throw new Error('远程不存在')
  if (!known) throw new Error('找不到该提交')
  const seen = seenOut.trim()
  // What the remote branch had at the last fetch must be part of the pushed history; a real remote enforces it again.
  if (seen && Number((await ctx.git(['rev-list', '--count', `${c.hash}..${seen}`, '--'])).trim()) > 0)
    throw new Error('不是快进：远程分支上有这个提交之外的提交，请先拉取')
  // No force: the remote rejects anything that is not a fast-forward.
  return ctx.write(['push', '--progress', '--', c.remote, `${c.hash}:refs/heads/${c.branch}`], { progress: true })
}
