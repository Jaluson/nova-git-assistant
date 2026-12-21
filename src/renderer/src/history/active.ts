// Owner: integration. What the open history view offers to parts outside it (sidebar drops, the command palette).
import type { DragEvent, HTMLAttributes } from 'react'
import type { Commit } from '../../../shared/ipc'
import { branchDropProps } from './drag'
import type { Shared } from './types'

type Active = { shared: Shared; commits: Commit[] }
let active: Active | undefined

/** Called by the history view while it is mounted (undefined when it goes away). */
export function setActiveHistory(next: Active | undefined) {
  active = next
}
/** The open history view's shared context and the commits picked in it (the focused one when none are), if any. */
export const activeHistory = () => active

/**
 * Drop handlers for a sidebar branch row: a commit dragged from the history can be dropped on it. The handlers look
 * up the history view when the event happens, as commits are only dragged while it is open.
 */
export function sidebarDropProps(branch: string): HTMLAttributes<HTMLElement> {
  const call = (name: 'onDragOver' | 'onDragLeave' | 'onDrop') => (e: DragEvent<HTMLElement>) => {
    if (active) branchDropProps(active.shared, branch)[name]?.(e)
  }
  return { onDragOver: call('onDragOver'), onDragLeave: call('onDragLeave'), onDrop: call('onDrop') }
}
