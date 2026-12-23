import { useEffect } from 'react'
import type { RepoSessions } from './useRepoSessions'

/** Adds a folder dropped on the window (see window.ts). */
export function useDrop(manage: RepoSessions['manage']) {
  // A folder dropped on the window is offered as a repository; the main process asks the user to confirm.
  useEffect(() => {
    const onDrop = (e: Event) => void manage({ op: 'addPath', path: (e as CustomEvent<string>).detail })
    window.addEventListener('nova:drop', onDrop)
    return () => window.removeEventListener('nova:drop', onDrop)
  }, [])
}
