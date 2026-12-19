import type { Vars } from '../../shared/i18n'

export type DiffLine = {
  kind: 'add' | 'del' | 'same' | 'note'
  text: string
  old?: number
  new?: number
}
export type Hunk = {
  header: string
  section: string
  lines: DiffLine[]
  oldStart: number
  newStart: number
  /** Unchanged lines hidden between the previous hunk (or the file start) and this one. */
  hidden: number
}
export type ParsedDiff = {
  hunks: Hunk[]
  /** Human readable facts from the file header: new file, mode change, rename. */
  notes: Note[]
  binary: boolean
  added: number
  removed: number
}

const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/

/** Parses the unified diff of a single file. Raw `diff --git`/`index`/`---`/`+++` lines are dropped. */
export function parseDiff(text: string): ParsedDiff {
  const result: ParsedDiff = { hunks: [], notes: [], binary: false, added: 0, removed: 0 }
  let hunk: Hunk | undefined
  let before = 0,
    after = 0
  const source = text.endsWith('\n') ? text.slice(0, -1) : text
  if (!source) return result
  for (const line of source.split('\n')) {
    const match = hunkHeader.exec(line)
    if (match) {
      before = Number(match[1])
      after = Number(match[2])
      const previous = result.hunks.at(-1)
      hunk = {
        header: line.slice(0, line.indexOf('@@', 2) + 2),
        section: match[3],
        lines: [],
        oldStart: before,
        newStart: after,
        hidden: Math.max(0, previous ? before - previousEnd(previous) : before - 1),
      }
      result.hunks.push(hunk)
      continue
    }
    if (hunk && /^[ +\\-]/.test(line)) {
      if (line.startsWith('+')) {
        hunk.lines.push({ kind: 'add', text: line.slice(1), new: after++ })
        result.added++
      } else if (line.startsWith('-')) {
        hunk.lines.push({ kind: 'del', text: line.slice(1), old: before++ })
        result.removed++
      } else if (line.startsWith('\\')) hunk.lines.push({ kind: 'note', text: '文件末尾没有换行' })
      else hunk.lines.push({ kind: 'same', text: line.slice(1), old: before++, new: after++ })
      continue
    }
    // A new header (e.g. "diff --git" of a second file) ends the current hunk.
    hunk = undefined
    const note = headerNote(line)
    if (note === 'binary') result.binary = true
    else if (note) result.notes.push(note)
  }
  return result
}

/** A header fact: a Chinese template and its values, so each language can word it. */
export type Note = { text: string; vars?: Vars }

function headerNote(line: string): Note | 'binary' | undefined {
  if (/^Binary files .* differ$/.test(line) || line === 'GIT binary patch') return 'binary'
  let m
  if ((m = /^new file mode (\d+)/.exec(line))) return { text: '新文件 · {mode}', vars: { mode: m[1] } }
  if ((m = /^deleted file mode (\d+)/.exec(line))) return { text: '已删除 · {mode}', vars: { mode: m[1] } }
  if ((m = /^old mode (\d+)/.exec(line))) return { text: '原权限 {mode}', vars: { mode: m[1] } }
  if ((m = /^new mode (\d+)/.exec(line))) return { text: '新权限 {mode}', vars: { mode: m[1] } }
  if ((m = /^rename from (.+)/.exec(line))) return { text: '重命名自 {path}', vars: { path: m[1] } }
  if ((m = /^copy from (.+)/.exec(line))) return { text: '复制自 {path}', vars: { path: m[1] } }
  if ((m = /^similarity index (\d+%)/.exec(line))) return { text: '相似度 {value}', vars: { value: m[1] } }
  return undefined
}

/** First old line number after a hunk. */
function previousEnd(hunk: Hunk) {
  // A hunk without old lines ("-5,0") inserts after line oldStart.
  let end = hunk.oldStart + 1
  for (const l of hunk.lines) if (l.old !== undefined) end = l.old + 1
  return end
}

/** One row of the side-by-side view: indexes into the hunk's lines for each side. */
export type SplitRow = { left?: number; right?: number }

/** Lays a hunk out side by side: context on both sides, deletions facing their additions. */
export function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  for (let i = 0; i < lines.length; ) {
    const kind = lines[i].kind
    if (kind === 'same' || kind === 'note') {
      rows.push(kind === 'same' ? { left: i, right: i } : lines[i - 1]?.kind === 'add' ? { right: i } : { left: i })
      i++
      continue
    }
    const dels: number[] = []
    const adds: number[] = []
    while (i < lines.length && lines[i].kind === 'del') dels.push(i++)
    while (i < lines.length && lines[i].kind === 'add') adds.push(i++)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] })
  }
  return rows
}

export type Mark = { top: number; height: number; kind: 'add' | 'del' | 'mod' }

/**
 * Where the changed runs sit along the diff, as fractions of its row count. Computed from the
 * parsed lines rather than measured from the page, so hunks the browser has not laid out
 * (long diffs skip off-screen hunks) still get their marks.
 */
export function changeMarks(parsed: ParsedDiff, split: boolean, folded: ReadonlySet<number> = new Set()): Mark[] {
  let rows = 0
  const runs: { at: number; len: number; kind: Mark['kind'] }[] = []
  const change = (kind: Mark['kind']) => {
    const last = runs.at(-1)
    if (last && last.kind === kind && last.at + last.len === rows) last.len++
    else runs.push({ at: rows, len: 1, kind })
    rows++
  }
  parsed.hunks.forEach((hunk, i) => {
    if (hunk.hidden) rows++
    rows++
    if (folded.has(i)) return
    if (split) {
      for (const { left, right } of splitRows(hunk.lines)) {
        const del = left !== undefined && hunk.lines[left].kind === 'del'
        const add = right !== undefined && hunk.lines[right].kind === 'add'
        if (del || add) change(del && add ? 'mod' : add ? 'add' : 'del')
        else rows++
      }
    } else
      for (const line of hunk.lines) {
        if (line.kind === 'add' || line.kind === 'del') change(line.kind)
        else rows++
      }
  })
  return rows ? runs.map((r) => ({ top: r.at / rows, height: r.len / rows, kind: r.kind })) : []
}
