import { useCallback, useEffect, useRef, useState } from 'react'
import type { Repo, Summary } from '@shared/ipc'
import { pool } from '@shared/batch'
import { errorText } from '@/git/session'

const api = window.nova
/** Status reads that run at once; each is one `git status`, so a long list does not swamp the disk. */
const READS = 4

/**
 * Cheap status of many repositories (branch, tracking, change counts), for the overview and
 * for planning batch operations. Reads only; repositories whose folder is gone are not read.
 */
export function useSummaries(repos: readonly Repo[], missing: readonly string[], onRead: (id: string, s: Summary) => void) {
  const [summaries, setSummaries] = useState<Record<string, Summary>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const latest = useRef({ repos, missing })
  latest.current = { repos, missing }
  const read = useRef(onRead)
  read.current = onRead
  const inFlight = useRef(new Set<string>())
  /** Asked for while being read: that read may have begun before the change, so they are read once more. */
  const again = useRef(new Set<string>())
  /** Re-reads the given repositories, or all of them. Resolves to the fresh summaries. */
  const reload = useCallback(async (ids?: readonly string[]) => {
    const { repos, missing } = latest.current
    const asked = repos.filter((r) => (!ids || ids.includes(r.id)) && !missing.includes(r.id))
    for (const r of asked) if (inFlight.current.has(r.id)) again.current.add(r.id)
    const wanted = asked.filter((r) => !inFlight.current.has(r.id))
    if (!ids) setLoading(true)
    wanted.forEach((r) => inFlight.current.add(r.id))
    const fresh: Record<string, Summary> = {}
    try {
      await pool(wanted, READS, async (r) => {
        try {
          let s: Summary
          do {
            again.current.delete(r.id)
            s = await api.run(r.id, { op: 'summary' })
          } while (again.current.has(r.id))
          fresh[r.id] = s
          read.current(r.id, s)
          setSummaries((prev) => (JSON.stringify(prev[r.id]) === JSON.stringify(s) ? prev : { ...prev, [r.id]: s }))
          setErrors((prev) => {
            if (!(r.id in prev)) return prev
            const next = { ...prev }
            delete next[r.id]
            return next
          })
        } catch (e) {
          setErrors((prev) => ({ ...prev, [r.id]: errorText(e) }))
        } finally {
          inFlight.current.delete(r.id)
          again.current.delete(r.id)
        }
      })
    } finally {
      if (!ids) setLoading(false)
    }
    return fresh
  }, [])
  // Forget repositories that left the list.
  useEffect(() => {
    const ids = new Set(repos.map((r) => r.id))
    const keep = <T,>(m: Record<string, T>) =>
      Object.keys(m).every((k) => ids.has(k)) ? m : Object.fromEntries(Object.entries(m).filter(([k]) => ids.has(k)))
    setSummaries(keep)
    setErrors(keep)
  }, [repos])
  return { summaries, errors, loading, reload }
}
