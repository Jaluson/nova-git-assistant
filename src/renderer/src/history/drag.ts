// Owner: R6. Dragging commits: onto another commit (fix up into it), onto a sidebar branch, and in the rebase panel.
import type { HTMLAttributes } from 'react'
import type { Commit } from '../../../shared/ipc'
import type { Shared } from './types'

/** Data type of a dragged commit (its full hash), for drop targets outside the history such as sidebar branches. */
export const COMMIT_DRAG_TYPE = 'application/x-nova-commit'

/** Props for a history row: makes it draggable and a drop target. Spread onto the row element. */
export function useCommitDrag(shared: Shared, list: Commit[]): { rowProps: (hash: string) => HTMLAttributes<HTMLElement> } {
  void shared
  void list
  return { rowProps: () => ({}) }
}
