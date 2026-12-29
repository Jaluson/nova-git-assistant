import { useCallback, useRef, useState } from 'react'

/**
 * Something that went wrong in a repository (`repo` '' for the app itself). It is said across the top first, runs to the
 * sidebar as a drop (`flying`) and is kept there (`landed`) until it is closed or tried again.
 */
export type Failure = {
  key: number
  repo: string
  message: string
  /** Reading the repository failed: a later read that works settles it. */
  read: boolean
  phase: 'said' | 'flying' | 'landed'
}

/** Most failures kept of one repository; the oldest give way. */
const KEPT = 5

export function useFailures() {
  const [failures, set] = useState<Failure[]>([])
  const serial = useRef(0)
  /** The same words about the same repository are said again, not listed twice. */
  const report = useCallback((repo: string, message: string, read = false) => {
    const next: Failure = { key: ++serial.current, repo, message, read, phase: 'said' }
    set((all) => {
      const others = all.filter((f) => f.repo !== repo || f.message !== message)
      const same = others.filter((f) => f.repo === repo)
      const out = same.length >= KEPT ? same[0].key : 0
      return [...others.filter((f) => f.key !== out), next]
    })
  }, [])
  const move = useCallback((key: number, phase: Failure['phase']) => set((all) => all.map((f) => (f.key === key ? { ...f, phase } : f))), [])
  const drop = useCallback((key: number) => set((all) => all.filter((f) => f.key !== key)), [])
  const settleReads = useCallback(
    (repo: string) => set((all) => (all.some((f) => f.read && f.repo === repo) ? all.filter((f) => !(f.read && f.repo === repo)) : all)),
    [],
  )
  return { failures, report, move, drop, settleReads }
}
