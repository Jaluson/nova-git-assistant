/**
 * Builds a patch for part of one hunk, for line-level stage, unstage and discard.
 *
 * `stage` applies a working-tree diff to the index, so unselected additions are left out and
 * unselected deletions stay as context. `unstage` and `discard` apply a diff in reverse
 * (index→HEAD against the index, or working tree→index against the working tree), so the
 * roles swap: unselected additions stay as context and unselected deletions are left out.
 */
export type PatchMode = 'stage' | 'unstage' | 'discard'

type RawHunk = { header: string; start: number; section: string; lines: string[] }

const hunkHead = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@(.*)$/

/** Splits the diff of one file into its header lines and hunks. Hunk lines keep their prefix. */
export function splitDiff(text: string): { head: string[]; hunks: RawHunk[] } {
  const source = text.endsWith('\n') ? text.slice(0, -1) : text
  const head: string[] = []
  const hunks: RawHunk[] = []
  let hunk: RawHunk | undefined
  for (const line of source ? source.split('\n') : []) {
    const match = hunkHead.exec(line)
    if (match) {
      hunk = {
        header: line.slice(0, line.indexOf('@@', 2) + 2),
        start: Number(match[1]),
        section: match[2],
        lines: [],
      }
      hunks.push(hunk)
    } else if (hunk && /^[ +\\-]/.test(line)) hunk.lines.push(line)
    else if (!hunks.length) head.push(line)
    else hunk = undefined
  }
  return { head, hunks }
}

export function buildPatch(
  text: string,
  hunkIndex: number,
  from: number,
  to: number,
  header: string,
  mode: PatchMode,
): string {
  const { head, hunks } = splitDiff(text)
  const hunk = hunks[hunkIndex]
  if (!hunk || hunk.header !== header) throw new Error('差异已变化，请刷新后重试')
  if (from < 0 || to >= hunk.lines.length || from > to) throw new Error('选中的行已超出差异范围')
  if (head.some((line) => /^(?:new file mode|deleted file mode|rename |copy |Binary files|GIT binary patch)/.test(line)))
    throw new Error('新增、删除、重命名或二进制文件不支持按行操作')
  const reverse = mode !== 'stage'
  const out: string[] = []
  let touched = false
  let kept = true
  hunk.lines.forEach((line, i) => {
    const selected = i >= from && i <= to
    const mark = line[0]
    if (mark === ' ') {
      out.push(line)
      kept = true
    } else if (mark === '\\') {
      if (kept) out.push(line)
    } else if (selected) {
      out.push(line)
      touched = true
      kept = true
    } else if ((mark === '+') === reverse) {
      // Stays in the file untouched: becomes context.
      out.push(' ' + line.slice(1))
      kept = true
    } else kept = false
  })
  if (!touched) throw new Error('没有选中可操作的行')
  const oldCount = out.filter((l) => l[0] === ' ' || l[0] === '-').length
  const newCount = out.filter((l) => l[0] === ' ' || l[0] === '+').length
  const section = hunk.section
  return [...head, `@@ -${hunk.start},${oldCount} +${hunk.start},${newCount} @@${section}`, ...out].join('\n') + '\n'
}
