// Owner: R6. The commands of the command palette that act on the commit(s) in focus.
import type { Commit } from '@shared/ipc'
import { cherryPickPrompt, type Entry, ignoreEntry, keyOf, placeEntries, rewriteEntries, selectionEntries } from './commitActions'
import type { Shared } from './types'

export type ContextCommand = { label: string; keys?: string; run: () => void; disabled?: string }

const asCommand = (e: Entry): ContextCommand => ({
  label: e.name,
  keys: e.key ? keyOf(e.key) : undefined,
  run: e.run,
  disabled: e.reason || undefined,
})

/** Commands for the focused commit, or for the picked ones (newest first): each is usable or says why not. */
export function contextCommands(shared: Shared, commits: Commit[]): ContextCommand[] {
  if (!commits.length) return []
  if (commits.length > 1) return selectionEntries(shared, commits).map(asCommand)
  const c = commits[0]!
  const entries: Entry[] = []
  // A commit off the current branch cannot be rewritten; its commands would all be greyed out.
  if (shared.reach?.has(c.hash) !== false) entries.push(...rewriteEntries(shared, c))
  entries.push(
    {
      name: 'Cherry-pick 到当前分支…',
      key: 'historyPick',
      reason: shared.status.operation ? '有未完成的操作，请先完成或中止' : '',
      run: () => void cherryPickPrompt(shared, c),
    },
    ignoreEntry(shared, [c]),
    ...placeEntries(shared, c),
  )
  return entries.map(asCommand)
}
