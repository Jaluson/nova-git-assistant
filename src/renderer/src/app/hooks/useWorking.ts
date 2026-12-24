import type { TaskInfo } from '@shared/ipc'
import type { RepoSessions } from './useRepoSessions'

/** Repository actions that may ask something (a folder, a question) before they do anything. */
const asksFirst = new Set(['add', 'addPath', 'init', 'clone', 'locate', 'scan', 'trust', 'trash', 'chooseGit', 'chooseEditor'])

/**
 * What may animate. A command holds its repository from the moment it is pressed, so buttons are disabled at
 * once; progress is shown only when the main process lists it as under way, not while it still checks or asks.
 */
export function useWorking({ id, managing, running, locks, manageLock }: RepoSessions, tasks: TaskInfo[]) {
  // By command as well as repository: a remote tag check beside it must not stand in for the one still asking.
  const active = Object.fromEntries(Object.entries(running).filter(([rid]) => tasks.some((t) => t.repo === rid && t.op === locks.current[rid])))
  const op = manageLock.current
  const managed = asksFirst.has(op) && !tasks.some((t) => t.op === op) ? '' : managing
  return {
    /** Label of what is under way for the open repository, or ''. */
    working: managed || active[id] || '',
    /** The same for each repository, by repository id. */
    active,
  }
}
