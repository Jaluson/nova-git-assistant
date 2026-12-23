import { visitRepo } from '../shared/repos'
import type { AppRequest } from '../shared/ipc'
import { store, win } from './context'
import { syncShell } from './shell'

/** Brings the window back from the tray, the taskbar or behind others. */
export function showWindow() {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
/** Asks the page for something that was started outside it. */
export function request(what: AppRequest) {
  if (win && !win.isDestroyed()) win.webContents.send('shortcut', what)
}
/** Shows the window with the tab of repository `id`; one that is no longer registered changes nothing. */
export async function showRepo(id: string | undefined) {
  showWindow()
  if (!id || !store.value.repos.some((r) => r.id === id)) return
  if (id !== store.value.active) {
    await store.update((v) => visitRepo(v, id, Date.now()))
    syncShell()
    request('reload')
  }
  // The page may have something else in front of the repository.
  request('show')
}
