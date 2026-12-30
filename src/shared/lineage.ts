// How a range with merges may be rewritten. A line is a run of commits that each follow the one before: it starts at
// the range's first commit, after a fork or at a merge. Commits are reordered and folded within their line only.

export type Linked = { hash: string; parents?: readonly string[] }

export const isMerge = (c: Linked) => (c.parents?.length ?? 0) > 1

/** The line of each commit, named by its first commit. Without parents everything is one line. */
export function lineage(commits: readonly Linked[]): Map<string, string> {
  const known = new Map(commits.map((c) => [c.hash, c]))
  const children = new Map<string, number>()
  for (const c of commits) for (const p of c.parents ?? []) children.set(p, (children.get(p) ?? 0) + 1)
  const lines = new Map<string, string>()
  /** The commit `c` follows in its line. */
  const before = (c: Linked) => {
    const [parent, ...more] = c.parents ?? []
    return parent && !more.length && children.get(parent) === 1 ? known.get(parent) : undefined
  }
  for (const start of commits) {
    if (!start.parents) {
      lines.set(start.hash, '')
      continue
    }
    const walked: string[] = []
    let c: Linked = start
    while (!lines.has(c.hash)) {
      walked.push(c.hash)
      const previous = before(c)
      if (!previous) break
      c = previous
    }
    const line = lines.get(c.hash) ?? c.hash
    for (const hash of walked) lines.set(hash, line)
  }
  return lines
}

/**
 * The index of the first commit, in the order a plan gives, that was moved over a merge or a fork; -1 when none was.
 * A line must stay after the lines it grows from, and a merge first in its own.
 */
export function misplaced(ordered: readonly Linked[]): number {
  const lines = lineage(ordered)
  const first = new Map<string, number>()
  const last = new Map<string, number>()
  ordered.forEach((c, i) => {
    const line = lines.get(c.hash)!
    if (!first.has(line)) first.set(line, i)
    last.set(line, i)
  })
  return ordered.findIndex((c, i) => {
    const line = lines.get(c.hash)!
    if (isMerge(c) && first.get(line) !== i) return true
    return (c.parents ?? []).some((p) => {
      const from = lines.get(p)
      return from !== undefined && from !== line && last.get(from)! >= first.get(line)!
    })
  })
}
