import { useEffect, useRef } from 'react'
import { planBatch } from '@shared/batch'
import type { useBatch } from './useBatch'
import type { GitWrite } from './useGitWrite'
import type { RepoSessions } from './useRepoSessions'

/**
 * Optional timed Fetch. It runs like a manual one, so progress, logs and errors look the same.
 * With "all repositories" it plans a batch Fetch from fresh summaries; the main process queues it.
 */
export function useAutoFetch(
  { id, prefs, sums, current, stateRef, locks, manageLock }: RepoSessions,
  { write, runBatch, autoRemote }: { write: GitWrite['write']; runBatch: ReturnType<typeof useBatch>['runBatch']; autoRemote?: string },
) {
  const reloadAll = sums.reload
  const autoFetch = prefs?.autoFetch ?? 0
  const fetchAll = prefs?.fetchScope === 'all'
  const batchRef = useRef(runBatch)
  batchRef.current = runBatch
  useEffect(() => {
    if (!autoFetch || (!fetchAll && !autoRemote)) return
    const timer = setInterval(async () => {
      if (!fetchAll) {
        if (!manageLock.current && !locks.current[id] && current.current === id) void write({ op: 'fetch', remote: autoRemote! })
        return
      }
      const s = stateRef.current
      if (!s || manageLock.current) return
      const fresh = await reloadAll()
      void batchRef.current(
        'fetch',
        planBatch('fetch', s.repos, fresh, s.missing, locks.current).filter((step) => step.command),
        true,
      )
    }, autoFetch * 60000)
    return () => clearInterval(timer)
  }, [autoFetch, autoRemote, fetchAll, id, reloadAll])
}
