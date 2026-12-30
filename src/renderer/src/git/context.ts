import type { MouseEvent, ReactNode } from 'react'
import type { Command, Action as ManageAction, Status } from '@shared/ipc'
import type { Label } from '@/ui/label'
import type { Option } from '@/ui/Menu'

export type Action = {
  label: Label
  icon: ReactNode
  run: () => void
  disabled?: boolean
  danger?: boolean
}
/** Opens the menu of `actions`: at the pointer, or with `title` grown out of the button that was pressed for it. */
export type Context = (event: MouseEvent<HTMLElement>, actions: (Action | Option)[], title?: string) => void
/** An action that copies; running it resolves to false when the text did not reach the clipboard. */
export type CopyingAction = Omit<Action, 'run'> & { run: () => Promise<boolean> }
export type Copy = (text: string, label: string) => CopyingAction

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

export type Stash = Status['stashes'][number]

export type View = 'changes' | 'history' | 'insights'
/** Puts a list and its detail on screen; the view passes both, the workspace owns the divider and its place. */
export type Layout = (list: ReactNode, detail: ReactNode, options?: { of?: 'changes' | 'history'; full?: boolean; /** The detail brings its own sheets of glass. */ bare?: boolean; /** There is no detail: the list has the whole view. */ alone?: boolean }) => ReactNode
/** Runs a Git command in the open repository; null when it failed or was cancelled. */
export type Write = (c: Command) => Promise<string | null>
export type Manage = (a: ManageAction) => void
export type Menu = (event: MouseEvent<HTMLElement>, actions: Option[], title?: string) => void
