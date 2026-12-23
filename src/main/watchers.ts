import { relative } from 'node:path'
import type { Repo } from '../shared/ipc'
import { watchedTabs } from '../shared/repos'
import { store, win } from './context'
import { invalidateRefs } from './git'
import { within } from './platform'
import { service } from './repositories'
import { RepoWatcher } from './watch'

type Watched = { watcher: RepoWatcher; path: string; timer?: NodeJS.Timeout }
/** One watcher per tab, by repository id. */
const watched = new Map<string, Watched>()
/** Repositories that changed while the window was in the tray: read once when it is back, not on every save. */
const unseen = new Set<string>()

function changed(id: string) {
  if (!win || win.isDestroyed()) return
  if (win.isVisible()) win.webContents.send('changed', id)
  else unseen.add(id)
}
/** The window is on screen again. */
export function tellUnseen() {
  const ids = [...unseen]
  unseen.clear()
  ids.forEach(changed)
}
function create(path: string): RepoWatcher {
  return new RepoWatcher(
    (id, refs) => {
      if (refs) invalidateRefs(path)
      changed(id)
    },
    400,
    (id) => {
      const entry = watched.get(id)
      if (!entry) return
      clearTimeout(entry.timer)
      entry.timer = setTimeout(() => void listIgnored(id), 1000)
    },
  )
}
/**
 * Folders Git ignores as a whole (build output, caches), so saving files there never re-reads the
 * status. Listed once per watched repository and again when a .gitignore changes; at most 5 seconds.
 */
async function listIgnored(id: string) {
  const entry = watched.get(id)
  if (!entry) return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    entry.watcher.ignore(id, await service(id, controller.signal).ignoredFolders(entry.path))
  } catch {
    entry.watcher.ignore(id, [])
  } finally {
    clearTimeout(timer)
  }
}
function stop(id: string) {
  const entry = watched.get(id)
  if (!entry) return
  clearTimeout(entry.timer)
  entry.watcher.stop()
  watched.delete(id)
}
function start({ id, path }: Repo) {
  const old = watched.get(id)
  if (old?.path === path && old.watcher.running) return
  stop(id)
  const entry: Watched = { watcher: create(path), path }
  watched.set(id, entry)
  entry.watcher.start(id, path)
  // One repository after the other, the open one first: its first read should not wait for the disk.
  looks = looks.then(() => look(id, entry))
}
let looks = Promise.resolve()
/** What Git has to be asked for before a repository is watched in full. */
async function look(id: string, entry: Watched) {
  if (watched.get(id) !== entry) return
  const { path } = entry
  // A linked worktree keeps HEAD, its index and the shared refs outside its folder; watch those too.
  const shared = service(id, AbortSignal.timeout(5000))
    .gitDirs(path)
    .then(({ own, common }) => {
      if (within(path, own)) return
      const name = relative(common, own).replace(/\\/g, '/')
      if (watched.get(id) === entry && name.startsWith('worktrees/')) entry.watcher.start(id, path, { dir: common, own: name })
    })
    .catch(() => {})
  await Promise.all([shared, listIgnored(id)])
}
export function stopWatching() {
  for (const id of [...watched.keys()]) stop(id)
}
/** Watches the repository on screen and the tabs used last; stops watching what is no longer open. */
export function watchOpen() {
  if (!win || win.isDestroyed()) return stopWatching()
  const wanted = watchedTabs(store.value)
  const ids = new Set(wanted.map((r) => r.id))
  for (const id of [...watched.keys()]) if (!ids.has(id)) stop(id)
  wanted.forEach(start)
}
