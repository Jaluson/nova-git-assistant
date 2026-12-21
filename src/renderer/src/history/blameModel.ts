// Owner: R5. Pure helpers of the blame view: groups to rows, age colours, line selection, the ignore list.
import type { BlameCommit, BlameGroup } from '../../../shared/ipc'

/** Height of one blame row in px; the list is virtualised on this. */
export const ROW_H = 20
/** The most commits `blame` accepts to look through (see the `ignore` field of the protocol). */
export const MAX_IGNORE = 100

/** Joins neighbouring groups of the same commit that follow each other directly, so one change reads as one block. */
export function mergeGroups(groups: readonly BlameGroup[]): BlameGroup[] {
  const sorted = groups.filter((g) => g.count > 0).sort((a, b) => a.start - b.start)
  const out: BlameGroup[] = []
  for (const g of sorted) {
    const last = out.at(-1)
    if (last && last.hash === g.hash && last.start + last.count === g.start) last.count += g.count
    else out.push({ ...g })
  }
  return out
}

/** Which group (index into `groups`) holds each line; -1 for a line no group covers. Index 0 is line 1. */
export function lineGroups(groups: readonly BlameGroup[], total: number): Int32Array {
  const map = new Int32Array(total).fill(-1)
  groups.forEach((g, i) => {
    for (let n = g.start; n < g.start + g.count && n <= total; n++) if (n >= 1) map[n - 1] = i
  })
  return map
}

/** First line (1-based) of the group that holds `line`, to tell where a block begins. */
export const isGroupStart = (groups: readonly BlameGroup[], map: Int32Array, line: number) => {
  const g = groups[map[line - 1]]
  return !!g && g.start === line
}

/**
 * How recent each commit is, 0 (oldest) to 1 (newest), by the rank of its date among the commits shown, so one
 * very old commit does not squash all others into the same shade. Uncommitted lines are the newest. One
 * commit alone is 1.
 */
export function ageRatios(commits: Record<string, BlameCommit>): Map<string, number> {
  const entries = Object.values(commits)
  const dated = [...new Set(entries.filter((c) => !c.uncommitted).map((c) => Date.parse(c.date) || 0))].sort(
    (a, b) => a - b,
  )
  const out = new Map<string, number>()
  for (const c of entries) {
    if (c.uncommitted) {
      out.set(c.hash, 1)
      continue
    }
    const rank = dated.indexOf(Date.parse(c.date) || 0)
    out.set(c.hash, dated.length < 2 ? 1 : rank / (dated.length - 1))
  }
  return out
}

/** Share (percent, 18–90) of the accent colour in a block's side bar: older is darker (less accent). */
export const ageMix = (ratio: number) => Math.round(18 + 72 * Math.min(1, Math.max(0, ratio)))

/** A selected run of lines, 1-based and inclusive; `from <= to`. */
export type LineRange = { from: number; to: number }

/** The range between two lines picked in any order, kept inside 1..total; undefined when there are no lines. */
export function lineRange(a: number, b: number, total: number): LineRange | undefined {
  if (total < 1) return undefined
  const clamp = (n: number) => Math.min(total, Math.max(1, Math.trunc(n) || 1))
  const x = clamp(a)
  const y = clamp(b)
  return { from: Math.min(x, y), to: Math.max(x, y) }
}

/** A click on a line number: plain starts a new selection at `line`, shift extends from the anchor. */
export function clickSelection(
  anchor: number | undefined,
  line: number,
  shift: boolean,
  total: number,
): { anchor: number; range: LineRange | undefined } {
  const base = shift && anchor !== undefined ? anchor : line
  return { anchor: base, range: lineRange(base, line, total) }
}

/** The lines (index range, end exclusive) to draw for a scroll position, with `overscan` rows either side. */
export function visibleRows(scrollTop: number, viewport: number, total: number, overscan = 12) {
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - overscan)
  const last = Math.min(total, Math.ceil((scrollTop + viewport) / ROW_H) + overscan)
  return { first, last: Math.max(first, last) }
}

/** Commit hashes are 40 (SHA-1) or 64 (SHA-256) hex digits. */
const HASH = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/

/** Cleans a stored ignore list: only well-formed hashes, no repeats, at most `MAX_IGNORE`; anything else gives []. */
export function parseIgnore(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const v of value) {
    if (typeof v === 'string' && HASH.test(v) && !out.includes(v)) out.push(v)
    if (out.length >= MAX_IGNORE) break
  }
  return out
}

/** Adds a commit to the list (newest last). A malformed hash or a full list leaves it unchanged. */
export function addIgnore(list: readonly string[], hash: string): string[] {
  if (!HASH.test(hash) || list.includes(hash) || list.length >= MAX_IGNORE) return [...list]
  return [...list, hash]
}

export const removeIgnore = (list: readonly string[], hash: string) => list.filter((h) => h !== hash)

/** The storage key of a repository's ignore list. */
export const ignoreKey = (repo: string) => `blame-ignore:${repo}`

