import type { Repo, Settings } from './ipc'

type Open = Pick<Settings, 'repos' | 'active' | 'tabs'>

/**
 * The repositories open in tabs, in tab order, without removed or repeated ones. A config written before there were
 * tabs has no list: the repository it had open is its only tab.
 */
export function openTabs({ repos, active, tabs }: Open): Repo[] {
  if (!tabs) {
    const open = repos.find((r) => r.id === active) ?? repos[0]
    return open ? [open] : []
  }
  return [...new Set(tabs)].flatMap((id) => repos.find((r) => r.id === id) ?? [])
}

/** The repository on screen, always one of the tabs; none when every tab is closed. */
export function activeRepo(settings: Open): Repo | undefined {
  const tabs = openTabs(settings)
  return tabs.find((r) => r.id === settings.active) ?? tabs[0]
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

/** How many tabs are watched for changes on disk. */
const WATCHED = 8
/** The repository on screen and the tabs used last: those whose changes are known without reading them again. */
export function watchedTabs(settings: Open): Repo[] {
  const active = activeRepo(settings)
  const rest = byRecent(openTabs(settings)).filter((r) => r !== active)
  return [...(active ? [active] : []), ...rest].slice(0, WATCHED)
}

/** Opens a repository, in its tab or in a new last one: it becomes the active and most recent one, without moving in the list. */
export function visitRepo(draft: Settings, id: string, now: number) {
  const repo = draft.repos.find((r) => r.id === id)
  if (!repo) throw Error('仓库已移除')
  const tabs = openTabs(draft).map((r) => r.id)
  draft.tabs = tabs.includes(id) ? tabs : [...tabs, id]
  draft.active = id
  // Strictly increasing, so two visits in the same millisecond still order correctly.
  const latest = Math.max(0, ...draft.repos.map((r) => r.opened ?? 0))
  repo.opened = Math.max(now, latest + 1)
}

/** Closes a tab; the repository stays in the list. Closing the one on screen shows the tab to its right, else to its left. */
export function closeTab(draft: Settings, id: string) {
  const tabs = openTabs(draft).map((r) => r.id)
  const at = tabs.indexOf(id)
  const active = activeRepo(draft)?.id
  draft.tabs = tabs.filter((tab) => tab !== id)
  draft.active = active === id ? (draft.tabs[at] ?? draft.tabs[at - 1]) : active
}

/** Moves a tab to position `to`; past the end means last. */
export function moveTab(draft: Settings, id: string, to: number) {
  const tabs = openTabs(draft).map((r) => r.id)
  if (!tabs.includes(id)) throw Error('标签已关闭')
  const active = activeRepo(draft)?.id
  draft.tabs = tabs.filter((tab) => tab !== id)
  draft.tabs.splice(to, 0, id)
  draft.active = active
}

/** Removes a repository from the list, and its tab with it. If that was the only tab, the most recent remaining one opens. */
export function forgetRepo(draft: Settings, id: string) {
  if (!draft.repos.some((r) => r.id === id)) throw Error('仓库已移除')
  const wasActive = activeRepo(draft)?.id === id
  closeTab(draft, id)
  draft.repos = draft.repos.filter((r) => r.id !== id)
  const next = byRecent(draft.repos)[0]?.id
  if (wasActive && !draft.active && next) {
    draft.tabs = [next]
    draft.active = next
  }
}

/** Git's refusal to read a folder that belongs to another account, which trusting the folder lifts. */
export const UNTRUSTED = /dubious ownership|safe\.directory/i

/**
 * The remote an upstream such as "origin/main" belongs to. Remote names may contain "/", so the
 * longest matching name wins. Without an upstream: "origin" if it exists, else the first remote.
 */
export function upstreamRemote(upstream: string, remotes: string[]): string {
  const owner = remotes.filter((r) => upstream.startsWith(r + '/')).sort((a, b) => b.length - a.length)[0]
  return owner ?? (remotes.includes('origin') ? 'origin' : (remotes[0] ?? ''))
}

/** What a failure says first: Git's own output follows a blank line and is left to the log. */
export const headline = (message: string) => message.split('\n\n')[0]!
