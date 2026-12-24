import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from '@/lib/persist'

/*
 * Commits the user marked to stay out of merges, per repository and by hash. The mark is this app's own and is kept in
 * its local storage: the repository is not touched, and a rewritten commit (a new hash) does not inherit it.
 */
const keyOf = (id: string) => 'ignored-merge:' + id
const cache = new Map<string, ReadonlySet<string>>()
const watchers = new Set<() => void>()

/** The marked commits of a repository. The same set until a mark changes. */
export function readIgnored(id: string): ReadonlySet<string> {
  let marked = cache.get(id)
  if (!marked) {
    const stored = readStored<unknown[]>(keyOf(id), [])
    marked = new Set(Array.isArray(stored) ? stored.filter((h): h is string => typeof h === 'string') : [])
    cache.set(id, marked)
  }
  return marked
}

export function setIgnored(id: string, hashes: string[], on: boolean) {
  const next = new Set(readIgnored(id))
  for (const hash of hashes) {
    if (on) next.add(hash)
    else next.delete(hash)
  }
  cache.set(id, next)
  writeStored(keyOf(id), [...next])
  watchers.forEach((changed) => changed())
}

function watch(changed: () => void) {
  watchers.add(changed)
  return () => void watchers.delete(changed)
}

/** `readIgnored` for a component: it draws again when a mark changes. */
export const useIgnored = (id: string) => useSyncExternalStore(watch, () => readIgnored(id))
