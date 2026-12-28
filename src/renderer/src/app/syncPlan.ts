import type { Status } from '@shared/ipc'

export type SyncOp = 'fetch' | 'pull' | 'push'
export type SyncPlan = {
  op: SyncOp
  /** How many commits wait to go this way. */
  count: number
  /** Both sides have commits the other lacks. */
  diverged: boolean
  /** The remote it goes to; none when there are several and nothing says which. */
  remote?: string
}
type Input = Pick<Status, 'branch' | 'detached' | 'head' | 'upstream' | 'ahead' | 'behind' | 'remotes'>

/**
 * What the sync button does next: bring in what the upstream has, else send what it lacks (also a branch that has no
 * upstream yet), else ask the remote for news.
 */
export function syncPlan({ branch, detached, head, upstream, ahead, behind, remotes }: Input): SyncPlan {
  const own = remotes
    .map((r) => r.name)
    .filter((name) => upstream?.startsWith(name + '/'))
    .sort((a, b) => b.length - a.length)[0]
  const remote = own ?? (remotes.length === 1 ? remotes[0]!.name : undefined)
  const diverged = !!ahead && !!behind
  if (behind) return { op: 'pull', count: behind, diverged, remote }
  if (ahead) return { op: 'push', count: ahead, diverged, remote }
  if (!upstream && branch && head && !detached) return { op: 'push', count: 0, diverged, remote }
  return { op: 'fetch', count: 0, diverged, remote }
}
