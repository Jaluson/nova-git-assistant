// Owner: R3. How the history is drawn, remembered per repository.
import { useCallback, useState } from 'react'
import { readStored, writeStored } from '../persist'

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
  density: 'compact' | 'standard' | 'comfortable'
}
export const defaultDisplay: DisplayPrefs = {
  dimOthers: false,
  firstParent: false,
  collapse: false,
  hidden: [],
  favorite: [],
  density: 'standard',
}

/** The display preferences of repository `id`, and a setter that saves a partial update. */
export function useDisplayPrefs(id: string): [DisplayPrefs, (patch: Partial<DisplayPrefs>) => void] {
  const [prefs, setPrefs] = useState<DisplayPrefs>(() => ({ ...defaultDisplay, ...readStored<Partial<DisplayPrefs>>('display:' + id, {}) }))
  const update = useCallback(
    (patch: Partial<DisplayPrefs>) =>
      setPrefs((prev) => {
        const next = { ...prev, ...patch }
        writeStored('display:' + id, next)
        return next
      }),
    [id],
  )
  return [prefs, update]
}
