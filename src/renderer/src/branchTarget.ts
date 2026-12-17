import type { Status } from '../../shared/ipc'

/**
 * Where double-clicking a remote branch leads: the local branch tracking it (`local`), whether that
 * branch is the current one (`here`), and the other worktree it is checked out in (`away`), which
 * opens instead because Git can't check one branch out in two places.
 */
export function remoteTarget(status: Pick<Status, 'branches' | 'worktrees' | 'branch' | 'detached'>, name: string) {
  const local = status.branches.find((b) => !b.remote && b.upstream === name)
  const here = !!local && !status.detached && status.branch === local.name
  const away = local && !here ? status.worktrees.find((w) => !w.current && w.branch === local.name) : undefined
  return { local, here, away }
}
