import { watch, type FSWatcher } from 'node:fs'

/** Files inside .git whose change means refs, HEAD or the index moved. */
const gitFiles = /^(?:HEAD|index|packed-refs|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|ORIG_HEAD|FETCH_HEAD|config|refs(?:\/.*)?|rebase-(?:merge|apply)(?:\/.*)?)$/

/** Whether a path (relative to the repository root, any separator) is worth a status refresh. */
export function relevant(name: string): boolean {
  const path = name.replace(/\\/g, '/')
  if (/(?:^|\/)node_modules(?:\/|$)/.test(path)) return false
  if (path.endsWith('.lock')) return false
  if (path === '.git' || path.startsWith('.git/')) return gitFiles.test(path.slice(5))
  return true
}

/**
 * For a linked worktree, whose Git files live outside its folder: whether a path relative to the
 * repository's common Git directory matters to it. Shared refs count, and of the per-worktree
 * files only those under its own `worktrees/<name>` folder.
 */
export function relevantShared(name: string, own: string): boolean {
  const path = name.replace(/\\/g, '/')
  if (path.endsWith('.lock')) return false
  if (path.startsWith('worktrees/')) return path.startsWith(own + '/') && gitFiles.test(path.slice(own.length + 1))
  return /^(?:packed-refs|config|refs(?:\/.*)?)$/.test(path)
}

/** A linked worktree's common Git directory and its own folder inside it (`worktrees/<name>`). */
export type SharedGit = { dir: string; own: string }

/**
 * Tells the window when the open repository changed on disk, so it can refresh at once
 * instead of waiting for the next poll. Events are debounced; the renderer still compares
 * the new status with the old one, so spurious events cost one status read at most.
 */
export class RepoWatcher {
  private watcher?: FSWatcher
  private shared?: FSWatcher
  private timer?: NodeJS.Timeout
  private current = ''
  constructor(
    private notify: (id: string) => void,
    private delay = 400,
  ) {}
  start(id: string, path: string, git?: SharedGit) {
    const key = [id, path, git?.dir ?? '', git?.own ?? ''].join('\0')
    if (this.current === key) return
    this.stop()
    this.current = key
    const changed = () => {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.notify(id), this.delay)
    }
    try {
      this.watcher = watch(path, { recursive: true, persistent: false }, (_event, name) => {
        if (name && relevant(String(name))) changed()
      })
      // Recursive watching is Windows/macOS only; elsewhere or on a vanished folder the poll still runs.
      this.watcher.on('error', () => this.stop())
      if (git) {
        this.shared = watch(git.dir, { recursive: true, persistent: false }, (_event, name) => {
          if (name && relevantShared(String(name), git.own)) changed()
        })
        this.shared.on('error', () => {
          this.shared?.close()
          this.shared = undefined
        })
      }
    } catch {
      this.watcher ??= undefined
    }
  }
  stop() {
    clearTimeout(this.timer)
    this.watcher?.close()
    this.shared?.close()
    this.watcher = undefined
    this.shared = undefined
    this.current = ''
  }
}
