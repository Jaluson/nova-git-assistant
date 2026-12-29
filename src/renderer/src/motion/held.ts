import { useEffect, useRef, useState } from 'react'

/**
 * How long what is on screen may stand in for what is being read; a read shorter than this then shows no loading state.
 * With nothing to stand in, the placeholder waits its own delay (ui/Skeleton/Skeleton.css). Starting
 * Git on Windows takes 40 to 80 ms and a view may need two reads in a row, so most of them are.
 */
export const HOLD_MS = 300

/** What to show: the value once it is there; while it loads the last one, until the wait ran out. */
export function pickHeld<T>(value: T, loading: boolean, last: { value: T } | undefined, expired: boolean): { value: T; held: boolean } {
  return loading && last && !expired ? { value: last.value, held: true } : { value, held: false }
}

/**
 * Keeps the last loaded value on screen while the next one loads, for `limit` at most, so a quick read swaps one content
 * for the next instead of passing through an empty state. `held` says the value belongs to an earlier request: whoever
 * shows it must not let it be acted on as if it were the current one. `late` says the wait ran out: put it on the element
 * around the value as `data-late`, so that a loading placeholder shows at once instead of after a delay of its own.
 */
export function useHeld<T>(value: T, loading: boolean, limit = HOLD_MS): { value: T; held: boolean; late: boolean } {
  const last = useRef<{ value: T }>(undefined)
  const [expired, setExpired] = useState(false)
  if (!loading) last.current = { value }
  // A read that ended closes the wait, also when the next one starts right away.
  if (!loading && expired) setExpired(false)
  useEffect(() => {
    if (!loading) return
    const timer = setTimeout(() => setExpired(true), limit)
    return () => clearTimeout(timer)
  }, [loading])
  return { ...pickHeld(value, loading, last.current, expired), late: loading && expired }
}

/** The entries written last, up to `limit`. */
export function recentCache<V>(limit: number) {
  const entries = new Map<string, V>()
  return {
    get: (key: string) => entries.get(key),
    has: (key: string) => entries.has(key),
    set(key: string, value: V) {
      entries.delete(key)
      entries.set(key, value)
      if (entries.size > limit) entries.delete(entries.keys().next().value!)
    },
  }
}
