import { useEffect, useRef } from 'react'
import type { RepoSessions } from './useRepoSessions'

/** Adds a folder dropped on the window (see window.ts). */
export function useDrop(add: (action: Parameters<RepoSessions['manage']>[0]) => unknown) {
  // The one of the latest drawing, which knows the workspace on screen.
  const latest = useRef(add)
  latest.current = add
  // A folder dropped on the window is offered as a repository; the main process asks the user to confirm.
  useEffect(() => {
    const onDrop = (e: Event) => void latest.current({ op: 'addPath', path: (e as CustomEvent<string>).detail })
    window.addEventListener('nova:drop', onDrop)
    return () => window.removeEventListener('nova:drop', onDrop)
  }, [])
}
