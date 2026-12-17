import type { Repo, Settings } from './ipc'

/**
 * The open repository. It is stored by id, so opening another repository no longer reorders the
 * list; a config written before that has no id, and its first repository is the open one.
 */
export function activeRepo(settings: Pick<Settings, 'repos' | 'active'>): Repo | undefined {
  return settings.repos.find((r) => r.id === settings.active) ?? settings.repos[0]
}

/**
 * Repositories, most recently opened first. Entries never opened keep their list order after
 * the opened ones, so an old config (list order was recency) still sorts the way it looked.
 */
export function byRecent(repos: readonly Repo[]): Repo[] {
  return repos
    .map((r, order) => ({ r, order }))
    .sort((a, b) => (b.r.opened ?? 0) - (a.r.opened ?? 0) || a.order - b.order)
    .map((x) => x.r)
}

/** Opens a repository: it becomes the active one and the most recent, without moving in the list. */
export function visitRepo(draft: Settings, id: string, now: number) {
  const repo = draft.repos.find((r) => r.id === id)
  if (!repo) throw Error('仓库已移除')
  draft.active = id
  // Strictly increasing, so two visits in the same millisecond still order correctly.
  const latest = Math.max(0, ...draft.repos.map((r) => r.opened ?? 0))
  repo.opened = Math.max(now, latest + 1)
}

/** Removes a repository from the list; if it was open, the most recent remaining one opens. */
export function forgetRepo(draft: Settings, id: string) {
  const i = draft.repos.findIndex((r) => r.id === id)
  if (i < 0) throw Error('仓库已移除')
  const wasActive = activeRepo(draft)?.id === id
  draft.repos.splice(i, 1)
  if (wasActive) draft.active = byRecent(draft.repos)[0]?.id
}
