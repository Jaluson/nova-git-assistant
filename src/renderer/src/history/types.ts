import type { MouseEvent, ReactNode } from 'react'
import type { Command, Status } from '../../../shared/ipc'
import type { Form, Label, Option } from '../components'
import type { TagRemotes } from '../useTagRemotes'

export type Action = {
  label: Label
  icon: ReactNode
  run: () => void
  disabled?: boolean
  danger?: boolean
}
export type Context = (event: MouseEvent<HTMLElement>, actions: (Action | Option)[]) => void
export type Copy = (text: string, label: string) => Action

/** A view shown in the history's detail column instead of the selected commit's detail. */
export type HistoryPanel =
  | { kind: 'detail' }
  /** Two commits, or a commit and the working tree ('work'), compared. */
  | { kind: 'compare'; from: string; to: string }
  /** The history of one file; `hash` is the commit it was opened from. */
  | { kind: 'fileHistory'; path: string; hash?: string }
  /** How some lines of a file came to be. */
  | { kind: 'lineHistory'; path: string; from: number; to: number; hash?: string }
  /** Who last changed each line of a file at a commit (default: the working tree file). */
  | { kind: 'blame'; path: string; hash?: string }
  /** The interactive rebase panel from commit `from` (oldest commit to rewrite) up to HEAD. */
  | { kind: 'rebase'; from: string }
  /** How each commit of a rewrite changed (after a rewrite, or picked from the operation log). */
  | { kind: 'rangeDiff'; base: string; before: string; after: string }

/** What every part of the history gets from the view that holds it. */
export type Shared = {
  id: string
  status: Status
  copy: Copy
  context: Context
  write: (c: Command) => Promise<string | null>
  prompt: (f: Form) => void
  /** What the remotes were last found to have of the tags. */
  tagRemotes: TagRemotes
  /** Asks where to check a commit out in a new worktree. */
  worktree?: (from: string) => void
  /** The loaded commits that HEAD reaches (HEAD included); a branch can only be reset to one of these. */
  reach?: Set<string>
  /** Opens a panel in the detail column; absent where there is no history view (then panels are not offered). */
  open?: (panel: HistoryPanel) => void
  /** Selects a commit in the list (read on its own when not loaded) and scrolls to it. */
  goto?: (hash: string) => void
  /** The commits picked in the list, in list order (one or more; the focused commit alone when nothing is picked). */
  picked?: string[]
}

export const short = (hash: string) => hash.slice(0, 8)
/** The CSS color of a graph lane. */
export const lane = (n: number) => `var(--lane-${n % 6})`
