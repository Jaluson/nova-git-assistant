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
 * Tells the window when the open repository changed on disk, so it can refresh at once
 * instead of waiting for the next poll. Events are debounced; the renderer still compares
 * the new status with the old one, so spurious events cost one status read at most.
 */
export class RepoWatcher {
  private watcher?: FSWatcher
  private timer?: NodeJS.Timeout
  private current = ''
  constructor(
    private notify: (id: string) => void,
    private delay = 400,
  ) {}
  start(id: string, path: string) {
    if (this.current === id + '\0' + path) return
    this.stop()
    this.current = id + '\0' + path
    try {
      this.watcher = watch(path, { recursive: true, persistent: false }, (_event, name) => {
        if (!name || !relevant(String(name))) return
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.notify(id), this.delay)
      })
      // Recursive watching is Windows/macOS only; elsewhere or on a vanished folder the poll still runs.
      this.watcher.on('error', () => this.stop())
    } catch {
      this.watcher = undefined
    }
  }
  stop() {
    clearTimeout(this.timer)
    this.watcher?.close()
    this.watcher = undefined
    this.current = ''
  }
}
