import { useCallback, useEffect, useRef, useState } from 'react'
import type { Refs } from '../../shared/ipc'
import { pool } from '../../shared/batch'
import { errorText } from './session'

const api = window.nova
/** Repositories read at once: each read is a few Git processes, so many open nodes do not start them all together. */
const READS = 3

/** What the branch tree knows about one repository that is not open: its refs, an error, or that it is being read. */
export type RefsState = { refs?: Refs; error?: string; loading: boolean }

/**
 * Branches, remotes and worktrees of the repositories whose tree node is open but which are not
 * the open repository (that one has its full status). Reads only. A repository is read when its
 * node opens, again when the window regains focus, and when `changeKey` changes (the open
 * repository's refs moved, which may be the same Git repository seen from another worktree).
 * Each repository keeps its own answer, so one that fails or is slow leaves the others as they are,
 * and an older read that finishes late never replaces a newer one.
 */
export function useRepoRefs(wanted: readonly string[], changeKey: string) {
  const [data, setData] = useState<Record<string, RefsState>>({})
  const serial = useRef<Record<string, number>>({})
  const read = useCallback(async (id: string, fresh: boolean) => {
    const token = (serial.current[id] = (serial.current[id] ?? 0) + 1)
    setData((prev) => ({ ...prev, [id]: { ...prev[id], error: undefined, loading: true } }))
    try {
      const refs = await api.run(id, { op: 'refs', ...(!fresh && { cached: true }) })
      if (serial.current[id] !== token) return
      setData((prev) => ({ ...prev, [id]: { refs, loading: false } }))
    } catch (e) {
      if (serial.current[id] !== token) return
      setData((prev) => ({ ...prev, [id]: { error: errorText(e), loading: false } }))
    }
  }, [])
  const key = wanted.join('\n')
  const ids = useRef(wanted)
  ids.current = wanted
  useEffect(() => {
    void pool(ids.current, READS, (id) => read(id, false))
  }, [key, changeKey, read])
  useEffect(() => {
    const focus = () => {
      void pool(ids.current, READS, (id) => read(id, true))
    }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [read])
  /** Reads these repositories again, skipping the cache: after a change made to them from the tree. */
  const reload = useCallback((id: string) => void read(id, true), [read])
  return { data, reload }
}
