import { type RefObject, useEffect, useRef } from 'react'

type Mark = { dirty: boolean; el?: HTMLElement | null }
/** Repositories with work in the window that is saved nowhere else, such as a rebase plan that has not run. */
const marks = new Map<string, Set<Mark>>()

/** A page that is only hidden (its tab or view is in the background) still counts: its elements stay in the document. */
export function hasUnsaved(id: string) {
  const all = marks.get(id)
  for (const mark of all ?? []) if (!mark.el?.isConnected) all!.delete(mark)
  return [...(all ?? [])].some((mark) => mark.dirty)
}

/** Says that the component drawing `root` holds unsaved work of repository `id` while `dirty` is set. */
export function useUnsaved(id: string, dirty: boolean, root: RefObject<HTMLElement | null>) {
  const mark = useRef<Mark>({ dirty })
  // Set while drawing, as effects do not run in a hidden page: a plan may finish running there.
  mark.current.dirty = dirty
  useEffect(() => {
    // Never taken back here: hiding a page ends its effects too. `hasUnsaved` drops what has left the document.
    mark.current.el = root.current
    marks.set(id, (marks.get(id) ?? new Set()).add(mark.current))
  })
}
