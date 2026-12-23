import { isAbsolute, relative } from 'node:path'
import { activeRepo } from '../shared/repos'
import { store, win } from './context'
import { invalidateRefs } from './git'
import { service } from './repositories'
import { RepoWatcher } from './watch'

export const watcher = new RepoWatcher(
  (id, refs) => {
    if (refs) invalidateRefs()
    if (win && !win.isDestroyed()) win.webContents.send('changed', id)
  },
  400,
  (id) => {
    clearTimeout(ignoreTimer)
    ignoreTimer = setTimeout(() => void listIgnored(id), 1000)
  },
)
let ignoreTimer: NodeJS.Timeout | undefined
let ignoredFor = ''
/**
 * Folders Git ignores as a whole (build output, caches), so saving files there never re-reads the
 * status. Listed once per open repository and again when a .gitignore changes; at most 5 seconds.
 */
async function listIgnored(id: string) {
  const repo = store.value.repos.find((r) => r.id === id)
  if (!repo) return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const out = await service(id, controller.signal).ignoredFolders(repo.path)
    watcher.ignore(id, out)
  } catch {
    watcher.ignore(id, [])
  } finally {
    clearTimeout(timer)
  }
}
/** Watches the open repository, or nothing when none is open. */
export function watchOpen() {
  const open = activeRepo(store.value)
  if (open && win && !win.isDestroyed()) {
    watcher.start(open.id, open.path)
    if (ignoredFor !== open.id + '\0' + open.path) {
      ignoredFor = open.id + '\0' + open.path
      void listIgnored(open.id)
    }
    // A linked worktree keeps HEAD, its index and the shared refs outside its folder; watch those too.
    void service(open.id, new AbortController().signal)
      .gitDirs(open.path)
      .then(({ own, common }) => {
        const inside = relative(open.path, own)
        if (!inside.startsWith('..') && !isAbsolute(inside)) return
        const name = relative(common, own).replace(/\\/g, '/')
        if (activeRepo(store.value)?.id === open.id && name.startsWith('worktrees/'))
          watcher.start(open.id, open.path, { dir: common, own: name })
      })
      .catch(() => {})
  } else watcher.stop()
}
