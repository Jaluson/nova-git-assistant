// Owner: R3. How the history is drawn, remembered per repository.
import { useCallback, useState } from 'react'
import { readStored, writeStored } from '@/lib/persist'

export type Density = 'compact' | 'standard' | 'comfortable'
export const DENSITIES: readonly Density[] = ['compact', 'standard', 'comfortable']
/** Most branch names kept in one list; matches the `hidden` limit of the `history` command. */
export const MAX_BRANCHES = 500

export type DisplayPrefs = {
  /** Commits not on the current branch are drawn faded. */
  dimOthers: boolean
  /** Only the first parent of merges is followed. */
  firstParent: boolean
  /** Runs of commits on one lane with nothing else going on fold into one row. */
  collapse: boolean
  /** Branches (names as in the branch list) left out of the history. */
  hidden: string[]
  /** Branches pinned to the top of the branch filter and given the first lanes. */
  favorite: string[]
  /** Row height. */
  density: Density
}
export const defaultDisplay: DisplayPrefs = {
  dimOthers: false,
  firstParent: false,
  collapse: false,
  hidden: [],
  favorite: [],
  density: 'standard',
}

/** A branch list without duplicates, empty names and non-strings, in first-seen order. */
export function uniqueNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const name of value) if (typeof name === 'string' && name && seen.size < MAX_BRANCHES) seen.add(name)
  return [...seen]
}

/** Keeps only the names that still exist; `existing` are the branch names of the repository. */
export function existingNames(names: readonly string[], existing: Iterable<string>): string[] {
  const all = new Set(existing)
  return uniqueNames(names).filter((name) => all.has(name))
}

/** Preferences from whatever was stored: each field is taken only if it has the right type, the rest is default. */
export function parseDisplay(raw: unknown): DisplayPrefs {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const bool = (x: unknown, fallback: boolean) => (typeof x === 'boolean' ? x : fallback)
  const hidden = uniqueNames(v.hidden)
  return {
    dimOthers: bool(v.dimOthers, defaultDisplay.dimOthers),
    firstParent: bool(v.firstParent, defaultDisplay.firstParent),
    collapse: bool(v.collapse, defaultDisplay.collapse),
    hidden,
    // A hidden branch cannot be a favorite: hiding wins.
    favorite: uniqueNames(v.favorite).filter((name) => !hidden.includes(name)),
    density: DENSITIES.includes(v.density as Density) ? (v.density as Density) : defaultDisplay.density,
  }
}

/** The display preferences saved for repository `id`. */
export const readDisplay = (id: string): DisplayPrefs => parseDisplay(readStored<unknown>('display:' + id, {}))
export const saveDisplay = (id: string, prefs: DisplayPrefs) => writeStored('display:' + id, prefs)

/** `prefs` with branches that no longer exist dropped from both lists (the same object when nothing changes). */
export function pruneDisplay(prefs: DisplayPrefs, existing: Iterable<string>): DisplayPrefs {
  const all = new Set(existing)
  const hidden = existingNames(prefs.hidden, all)
  const favorite = existingNames(prefs.favorite, all)
  return hidden.length === prefs.hidden.length && favorite.length === prefs.favorite.length
    ? prefs
    : { ...prefs, hidden, favorite }
}

/** Applies a partial update; the lists stay unique, and a branch that becomes hidden stops being a favorite. */
export function patchDisplay(prev: DisplayPrefs, patch: Partial<DisplayPrefs>): DisplayPrefs {
  return parseDisplay({ ...prev, ...patch })
}

/** The display preferences of repository `id`, and a setter that saves a partial update. */
export function useDisplayPrefs(id: string): [DisplayPrefs, (patch: Partial<DisplayPrefs>) => void] {
  const [prefs, setPrefs] = useState<DisplayPrefs>(() => readDisplay(id))
  const update = useCallback(
    (patch: Partial<DisplayPrefs>) =>
      setPrefs((prev) => {
        const next = patchDisplay(prev, patch)
        saveDisplay(id, next)
        return next
      }),
    [id],
  )
  return [prefs, update]
}
