import { useEffect, useSyncExternalStore } from 'react'
import type { Status } from '@shared/ipc'
import { readStored, writeStored } from '@/lib/persist'
import { refsKey } from './useRead'

/*
 * What the user marked to stay out of merges, per repository: commits by hash and branches by name. The marks are this
 * app's own and are kept in its local storage: the repository is not touched, and a rewritten commit (a new hash) does
 * not inherit one. A marked branch also covers the commits only it has; those are worked out anew as the refs move.
 */
const watchers = new Set<() => void>()
const changed = () => watchers.forEach((again) => again())

function watch(again: () => void) {
  watchers.add(again)
  return () => void watchers.delete(again)
}

/** One set of marks per repository. `read` answers the same set until a mark changes. */
function marks(prefix: string) {
  const cache = new Map<string, ReadonlySet<string>>()
  const read = (id: string): ReadonlySet<string> => {
    let marked = cache.get(id)
    if (!marked) {
      const stored = readStored<unknown[]>(prefix + id, [])
      marked = new Set(Array.isArray(stored) ? stored.filter((v): v is string => typeof v === 'string') : [])
      cache.set(id, marked)
    }
    return marked
  }
  const set = (id: string, values: string[], on: boolean) => {
    const next = new Set(read(id))
    for (const value of values) {
      if (on) next.add(value)
      else next.delete(value)
    }
    cache.set(id, next)
    writeStored(prefix + id, [...next])
    changed()
  }
  return { read, set }
}

const commits = marks('ignored-merge:')
const branches = marks('ignored-branch:')
/** The commits marked one by one, which is what a commit's menu takes off again. */
export const readIgnored = commits.read
export const setIgnored = commits.set
export const readIgnoredBranches = branches.read
export const setIgnoredBranches = branches.set

const fromBranches = new Map<string, ReadonlySet<string>>()
const joined = new Map<string, { own: ReadonlySet<string>; branch?: ReadonlySet<string>; all: ReadonlySet<string> }>()

/** Every commit to stay out of merges: marked itself, or only on a marked branch. */
export function readEffective(id: string): ReadonlySet<string> {
  const own = readIgnored(id)
  const branch = fromBranches.get(id)
  let known = joined.get(id)
  if (!known || known.own !== own || known.branch !== branch) {
    known = { own, branch, all: branch?.size ? new Set([...own, ...branch]) : own }
    joined.set(id, known)
  }
  return known.all
}

function setFromBranches(id: string, hashes: string[]) {
  const last = fromBranches.get(id)
  if ((last?.size ?? 0) === hashes.length && hashes.every((h) => last!.has(h))) return
  fromBranches.set(id, new Set(hashes))
  changed()
}

/** Whether merging this branch means merging a marked one: itself, or the same branch on the other side. */
export function coversBranch(marked: ReadonlySet<string>, list: Status['branches'], name: string) {
  if (marked.has(name)) return true
  const branch = list.find((b) => b.name === name)
  if (!branch) return false
  const twins = (local: Status['branches'][number]) => local.upstream.endsWith('/' + local.name)
  return branch.remote
    ? list.some((b) => !b.remote && b.upstream === name && twins(b) && marked.has(b.name))
    : twins(branch) && marked.has(branch.upstream)
}

/** `readEffective` for a component: it draws again when a mark changes. */
export const useIgnored = (id: string) => useSyncExternalStore(watch, () => readEffective(id))
export const useIgnoredCommits = (id: string) => useSyncExternalStore(watch, () => readIgnored(id))
export const useIgnoredBranches = (id: string) => useSyncExternalStore(watch, () => readIgnoredBranches(id))

/** Keeps the commits of the marked branches of the open repository up to date. */
export function useIgnoredSync(id: string, status?: Status) {
  const marked = useIgnoredBranches(id)
  const refs = status ? refsKey(status) : ''
  useEffect(() => {
    if (!id || !refs) return
    if (!marked.size) return setFromBranches(id, [])
    let live = true
    window.nova.run(id, { op: 'branchOnlyCommits', branches: [...marked] }).then(
      (hashes) => live && setFromBranches(id, hashes),
      // What was read before stays; the next change of the refs asks again.
      () => {},
    )
    return () => {
      live = false
    }
  }, [id, refs, marked])
}
