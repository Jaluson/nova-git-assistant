import { parentRepo, workspaceOf } from '@shared/workspaces'
import type { Repo, Status, Summary } from '@shared/ipc'

/** What an operation Git has under way is called. */
export const operations: Record<string, string> = { merge: '合并', 'cherry-pick': '拣选', revert: '还原', rebase: '变基' }

/** What waits to be dealt with in one repository, or with `id` '' in the app as a whole. */
export type Trouble = {
  id: string
  name: string
  operation: Status['operation']
  /** The conflicted files. Only the open repository's are known by name. */
  files: string[]
  conflicts: number
  missing: boolean
  /** Without a `key` it is what reading a repository in the background said: it goes when a read works. */
  errors: { key?: number; message: string }[]
}

type Known = {
  repos: readonly Repo[]
  open: string
  status?: Status
  summaries: Readonly<Record<string, Summary>>
  errors: Readonly<Record<string, string>>
  missing: readonly string[]
  /** Failures that have arrived in the sidebar. */
  failures: readonly { key: number; repo: string; message: string }[]
}

export function troublesOf({ repos, open, status, summaries, errors, missing, failures }: Known): Trouble[] {
  const none = { operation: '' as const, files: [], conflicts: 0, missing: false, errors: [] }
  const of = (id: string) => failures.filter((f) => f.repo === id)
  const list = repos.map((r): Trouble => {
    const repo = { ...none, id: r.id, name: r.name, missing: missing.includes(r.id) }
    if (r.id !== open) {
      const own = of(r.id)
      const read = errors[r.id] && !own.some((f) => f.message === errors[r.id]) ? [{ message: errors[r.id] }] : []
      return { ...repo, conflicts: summaries[r.id]?.conflicts ?? 0, errors: [...own, ...read] }
    }
    const files = status?.changes.filter((c) => c.conflict).map((c) => c.path) ?? []
    return { ...repo, operation: status?.operation ?? '', files, conflicts: files.length, errors: of(r.id) }
  })
  list.push({ ...none, id: '', name: '', errors: of('') })
  // The open repository comes first.
  return list
    .filter((x) => x.conflicts || x.operation || x.missing || x.errors.length)
    .sort((a, b) => Number(b.id === open) - Number(a.id === open))
}

/**
 * The row of the tree each repository's troubles are counted on: its own, that of the repository it is a worktree
 * of, and for one with no row in the workspace on screen ('') the place beside the search box.
 */
export function byRow(list: readonly Trouble[], repos: readonly Repo[], open: string) {
  const entry = repos.find((r) => r.id === open)
  const space = entry ? workspaceOf(entry, repos) : ''
  const rows: Record<string, Trouble[]> = {}
  for (const x of list) {
    const own = repos.find((r) => r.id === x.id)
    const root = (own && parentRepo(own, repos)) || own
    const row = root && workspaceOf(root, repos) === space ? root.id : ''
    ;(rows[row] ??= []).push(x)
  }
  return rows
}

/** One for each conflicted file and each failure; an operation that only waits to be finished counts as one. */
const countOf = (x: Trouble) => x.conflicts + Number(!!x.operation && !x.conflicts) + (x.errors.length || Number(x.missing))
export const troubleCount = (list: readonly Trouble[]) => list.reduce((n, x) => n + countOf(x), 0)
