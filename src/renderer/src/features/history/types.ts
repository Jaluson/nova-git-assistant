import type { Command, Status } from '@shared/ipc'
import type { Form } from '@/ui/Dialog'
import type { Context, Copy, HistoryPanel } from '@/git/context'
import type { TagRemotes } from '@/git/useTagRemotes'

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
