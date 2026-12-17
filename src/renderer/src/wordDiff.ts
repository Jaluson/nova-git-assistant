import type { DiffLine } from './diffParse'

/** Half-open character range [start, end). */
export type Range = [number, number]

const tokenize = (s: string) => s.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? []

/**
 * Character ranges that differ between an old and a new line, found with a token-level LCS.
 * Returns undefined when the lines share too little for a word diff to help (the whole line
 * is already marked) or are too long to compare cheaply.
 */
export function changedRanges(before: string, after: string): [Range[], Range[]] | undefined {
  if (before === after) return [[], []]
  const a = tokenize(before)
  const b = tokenize(after)
  if (a.length * b.length > 90000) return undefined
  // lcs[i][j]: common tokens of a[i..] and b[j..]
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const left: Range[] = []
  const right: Range[] = []
  const mark = (list: Range[], start: number, end: number) => {
    const last = list.at(-1)
    if (last && last[1] === start) last[1] = end
    else list.push([start, end])
  }
  let i = 0,
    j = 0,
    x = 0,
    y = 0,
    same = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      same += a[i].trim() ? a[i].length : 0
      x += a[i++].length
      y += b[j++].length
    } else if (j < b.length && (i === a.length || lcs[i][j + 1] >= lcs[i + 1][j])) {
      mark(right, y, (y += b[j++].length))
    } else {
      mark(left, x, (x += a[i++].length))
    }
  }
  const visible = Math.max(before.replace(/\s/g, '').length, after.replace(/\s/g, '').length)
  if (visible && same / visible < 0.3) return undefined
  return [left, right]
}

/** True when two lines differ only in whitespace. */
export const whitespaceOnly = (a: string, b: string) => a !== b && a.replace(/\s+/g, '') === b.replace(/\s+/g, '')

/**
 * Pairs each run of deleted lines with the run of added lines right after it, line by line.
 * Returns partner indexes in both directions.
 */
export function pairLines(lines: DiffLine[]): Map<number, number> {
  const partners = new Map<number, number>()
  for (let i = 0; i < lines.length; ) {
    if (lines[i].kind !== 'del') {
      i++
      continue
    }
    const dels: number[] = []
    while (i < lines.length && lines[i].kind === 'del') dels.push(i++)
    const adds: number[] = []
    while (i < lines.length && lines[i].kind === 'add') adds.push(i++)
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      partners.set(dels[k], adds[k])
      partners.set(adds[k], dels[k])
    }
  }
  return partners
}
