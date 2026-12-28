import type { Change } from '@shared/ipc'
import { isStaged, splitPath } from '@/lib/format'

/** Keep the first appearance of each folder and the order of the files inside it. */
export function byFolder(rows: Change[]) {
  const folders = new Map<string, Change[]>()
  for (const row of rows) {
    const dir = splitPath(row.path)[0].slice(0, -1)
    const files = folders.get(dir)
    if (files) files.push(row)
    else folders.set(dir, [row])
  }
  return folders
}

/** Conflicts and the commit cover the repository. Browsing and list actions use the matches, in display order. */
export function changeList(changes: Change[], needle: string, tree: boolean) {
  const conflicts = changes.filter((c) => c.conflict)
  const staged = changes.filter(isStaged)
  const work = changes.filter((c) => !c.conflict && c.y !== '.')
  const visible = (rows: Change[]) => {
    const matches = needle ? rows.filter((c) => c.path.toLowerCase().includes(needle)) : rows
    return tree ? [...byFolder(matches).values()].flat() : matches
  }
  const shownConflicts = visible(conflicts)
  const shownWork = visible(work)
  const shownStaged = visible(staged)
  const order = [
    ...shownConflicts.map(({ path }) => ({ path, index: false })),
    ...shownWork.map(({ path }) => ({ path, index: false })),
    ...shownStaged.map(({ path }) => ({ path, index: true })),
  ]
  return { conflicts, staged, work, shownConflicts, shownWork, shownStaged, order }
}
