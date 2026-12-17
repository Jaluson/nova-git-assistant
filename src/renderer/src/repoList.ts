import type { Repo, Status, Summary } from '../../shared/ipc'

/** What the switcher shows about one repository besides its name. */
export type RepoInfo = {
  branch: string
  detached: boolean
  changes: number
  conflicts: number
  ahead: number
  behind: number
}
/** `undefined` while loading, a summary when read, or `{ error }` when the folder cannot be read. */
export type RepoInfoState = RepoInfo | { error: string } | undefined

/** A full status (the open repository) or a summary (any other) as what the switcher shows. */
export function summarize(s: Status | Summary): RepoInfo {
  const changes = s.changes
  return {
    branch: s.branch,
    detached: s.detached,
    changes: typeof changes === 'number' ? changes : changes.length,
    conflicts: 'conflicts' in s ? s.conflicts : (s as Status).changes.filter((c) => c.conflict).length,
    ahead: s.ahead,
    behind: s.behind,
  }
}

export const isError = (i: RepoInfoState): i is { error: string } => !!i && 'error' in i

/**
 * Subsequence match against name and path. Returns a score (lower is better) or -1.
 * A contiguous match in the name beats a contiguous match in the path, which beats a scattered one.
 */
export function match(query: string, name: string, path: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 0
  const n = name.toLowerCase()
  const p = path.toLowerCase()
  const inName = n.indexOf(q)
  if (inName >= 0) return inName === 0 ? 0 : 1
  if (p.includes(q)) return 2
  const scattered = (text: string) => {
    let at = 0
    for (const ch of text) if (ch === q[at] && ++at === q.length) return true
    return false
  }
  return scattered(n) ? 3 : scattered(p) ? 4 : -1
}

export type Section = { key: string; title: string; repos: Repo[] }

/**
 * Splits an ordered list into sections: starred, then one per group (by name), then the rest.
 * Order within each section is kept. Without groups the rest is titled `rest`.
 */
export function groupSections(repos: readonly Repo[], rest = '最近仓库'): Section[] {
  const starred = repos.filter((r) => r.star)
  const others = repos.filter((r) => !r.star)
  const groups = [...new Set(others.map((r) => r.group).filter((g): g is string => !!g))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  )
  const sections: Section[] = []
  if (starred.length) sections.push({ key: 'star', title: '收藏', repos: starred })
  for (const g of groups) sections.push({ key: 'g:' + g, title: g, repos: others.filter((r) => r.group === g) })
  const loose = others.filter((r) => !r.group)
  if (loose.length) sections.push({ key: 'rest', title: groups.length ? '未分组' : rest, repos: loose })
  return sections
}

/**
 * Splits repositories into starred, group and recent sections. The caller's order is the recency
 * order (the current repository is first); a search sorts by match quality and keeps recency within it.
 */
export function arrange(repos: Repo[], query: string, current?: string): Section[] {
  const scored = repos
    .map((r, order) => ({ r, order, score: match(query, r.name, r.path) }))
    .filter((x) => x.score >= 0)
  const key = (x: (typeof scored)[number]) => (x.r.id === current ? -1 : x.order)
  scored.sort((a, b) => a.score - b.score || key(a) - key(b))
  return groupSections(scored.map((x) => x.r))
}

/** Names that appear more than once, so those rows also show their folder. */
export function duplicateNames(repos: Repo[]): Set<string> {
  const seen = new Set<string>()
  const dup = new Set<string>()
  for (const { name } of repos) (seen.has(name) ? dup : seen).add(name)
  return dup
}

/** Parent folder of a path, for telling same-named repositories apart. */
export function parentFolder(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts.slice(0, -1).join('\\')
}
