import type { Repo, Settings, Status, Summary } from './ipc'
import { activeRepo, byRecent, openTabs, upstreamRemote } from './repos'

/** A workspace is a group of the repository list; the one with the empty key holds the repositories in no group. */
export type Workspace = { key: string; repos: Repo[] }

const folder = (path: string) => path.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()

/** The listed repository that the entry of a linked worktree belongs to. */
export function parentRepo(repo: Repo, all: readonly Repo[]): Repo | undefined {
  if (!repo.worktreeOf) return undefined
  const of = folder(repo.worktreeOf)
  return all.find((r) => r.id !== repo.id && !r.worktreeOf && folder(r.path) === of)
}

/** A worktree goes where its repository is. */
export const workspaceOf = (repo: Repo, all: readonly Repo[]) => (parentRepo(repo, all) ?? repo).group ?? ''

/** The default workspace first, then by name. */
export function workspaces(all: readonly Repo[]): Workspace[] {
  const by = new Map<string, Repo[]>()
  for (const repo of all) {
    const key = workspaceOf(repo, all)
    by.set(key, [...(by.get(key) ?? []), repo])
  }
  return [...by]
    .sort(([a], [b]) => (!a ? -1 : !b ? 1 : a.localeCompare(b, 'zh-CN')))
    .map(([key, repos]) => ({ key, repos }))
}

type Tabbed = Pick<Settings, 'repos' | 'active' | 'tabs' | 'closedSpaces'>

/**
 * Closes the tab of a workspace: its repositories keep their place in the list, only their own tabs go. If the one on
 * screen was among them, the workspace to the right is shown, else the one to the left; none when every tab is closed.
 */
export function closeSpace(draft: Tabbed, key: string) {
  const spaces = workspaces(draft.repos)
  const at = spaces.findIndex((s) => s.key === key)
  if (at < 0) throw Error('工作空间已不存在')
  const active = activeRepo(draft)
  const closed = new Set([...(draft.closedSpaces ?? []), key])
  draft.closedSpaces = [...closed]
  const gone = new Set(spaces[at]!.repos.map((r) => r.id))
  const tabs = openTabs(draft).filter((r) => !gone.has(r.id)).map((r) => r.id)
  let next = active && !gone.has(active.id) ? active.id : undefined
  if (!next) {
    const open = (s: Workspace) => !closed.has(s.key)
    const beside = spaces.slice(at + 1).find(open) ?? spaces.slice(0, at).reverse().find(open)
    next = beside && byRecent(beside.repos)[0]?.id
  }
  draft.tabs = next && !tabs.includes(next) ? [...tabs, next] : next ? tabs : []
  draft.active = next
}

/** Opens the tabs of these workspaces again. */
export function reopenSpaces(draft: Tabbed, keys: readonly string[]) {
  if (draft.closedSpaces?.some((k) => keys.includes(k))) draft.closedSpaces = draft.closedSpaces.filter((k) => !keys.includes(k))
}

/** The repository on screen always has the tab of its workspace, however it came to be there. */
export const hiddenBehind = (settings: Tabbed) => {
  const active = activeRepo(settings)
  const key = active && workspaceOf(active, settings.repos)
  return key !== undefined && settings.closedSpaces?.includes(key) ? key : undefined
}

/** The repositories a workspace action runs in: not the extra folders of a repository that is in it already. */
export const members = (repos: readonly Repo[], all: readonly Repo[]) => repos.filter((r) => !parentRepo(r, all))

export type Refs = Pick<Status, 'branch' | 'detached' | 'branches' | 'remotes' | 'worktrees'>
/** What was read of one repository before a workspace action, or why it could not be read. */
export type Read = { repo: Repo; refs?: Refs; summary?: Summary; skip?: string }

/** A repository without the branch asked for: where it would be made from. */
export type Missing = {
  repo: Repo
  /** The remote branch of that name, which the new one would track. */
  from?: string
  /** The branch checked out now; '' when HEAD is detached. */
  base: string
  dirty: boolean
}
export type SwitchPlan = {
  go: { repo: Repo; dirty: boolean }[]
  already: Repo[]
  missing: Missing[]
  skipped: { repo: Repo; reason: string }[]
}

/** Sorts the repositories of a workspace by what switching them to `name` takes. */
export function planSwitch(name: string, reads: readonly Read[]): SwitchPlan {
  const plan: SwitchPlan = { go: [], already: [], missing: [], skipped: [] }
  for (const { repo, refs, summary, skip } of reads) {
    if (skip || !refs || !summary) plan.skipped.push({ repo, reason: skip ?? '状态未读取' })
    else if (!refs.detached && refs.branch === name) plan.already.push(repo)
    else if (refs.branches.some((b) => !b.remote && b.name === name)) {
      if (refs.worktrees.some((w) => !w.current && w.branch === name))
        plan.skipped.push({ repo, reason: '这个分支已在其他工作树中检出' })
      else if (summary.conflicts) plan.skipped.push({ repo, reason: '有未解决的冲突' })
      else plan.go.push({ repo, dirty: summary.tracked > 0 })
    } else {
      const remote = [summary.remote, ...refs.remotes.map((r) => r.name)]
        .map((r) => `${r}/${name}`)
        .find((full) => refs.branches.some((b) => b.remote && b.name === full))
      plan.missing.push({ repo, from: remote, base: refs.detached ? '' : refs.branch, dirty: summary.tracked > 0 })
    }
  }
  return plan
}

/** The local branches of a workspace worth switching to, the one worked on last first. */
export function workspaceBranches(reads: readonly Read[]) {
  const found = new Map<string, { name: string; have: number; on: number; date: string }>()
  let read = 0
  for (const { refs } of reads) {
    if (!refs) continue
    read++
    for (const b of refs.branches) {
      if (b.remote) continue
      const entry = found.get(b.name) ?? { name: b.name, have: 0, on: 0, date: '' }
      entry.have++
      if (!refs.detached && refs.branch === b.name) entry.on++
      if ((b.date ?? '') > entry.date) entry.date = b.date ?? ''
      found.set(b.name, entry)
    }
  }
  // One that every repository is on already is nowhere to go.
  return { read, list: [...found.values()].filter((b) => b.on < read).sort((a, b) => b.date.localeCompare(a.date)) }
}

/** The state of an open repository in the shape of a summary, so both count the same way. */
export function summaryOf(s: Status): Summary {
  const names = s.remotes.map((r) => r.name)
  return {
    head: s.head,
    branch: s.branch,
    detached: s.detached,
    upstream: s.upstream,
    ahead: s.ahead,
    behind: s.behind,
    changes: s.changes.length,
    tracked: s.changes.filter((c) => c.x !== '?' || c.y !== '?').length,
    conflicts: s.changes.filter((c) => c.conflict).length,
    remote: upstreamRemote(s.upstream, names),
  }
}

/** What a workspace adds up to, from what has been read of its repositories. */
export function totals(repos: readonly Repo[], summary: (id: string) => Summary | undefined) {
  const out = { branches: [] as string[], changes: 0, changed: 0, ahead: 0, behind: 0, conflicts: 0, read: 0, fetched: 0 }
  for (const { id } of repos) {
    const s = summary(id)
    if (!s) continue
    out.read++
    const branch = s.detached ? '' : s.branch
    if (branch && !out.branches.includes(branch)) out.branches.push(branch)
    out.changes += s.changes
    if (s.changes) out.changed++
    out.ahead += s.ahead
    out.behind += s.behind
    out.conflicts += s.conflicts
    if (s.fetched && (!out.fetched || s.fetched < out.fetched)) out.fetched = s.fetched
  }
  return out
}
