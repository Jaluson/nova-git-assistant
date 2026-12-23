import { Notification } from 'electron'
import { store, win } from './context'
import { mt } from './lang'

/** Clears the taskbar progress; a long task that ended in the background gets a flash and a notice. */
export function finished(id: string, op: string, started: number, error: unknown) {
  if (win.isDestroyed()) return
  if (error) {
    win.setProgressBar(1, { mode: 'error' })
    setTimeout(() => !win.isDestroyed() && win.setProgressBar(-1), 1500)
  } else win.setProgressBar(-1)
  if (win.isFocused() || Date.now() - started < 3000 || !store.value.prefs.notify) return
  win.flashFrame(true)
  if (Notification.isSupported()) {
    const name = store.value.repos.find((r) => r.id === id)?.name ?? ''
    new Notification({
      title: 'Nova-Git 助手',
      body: `${name} · ${mt(error ? '{op} 失败' : '{op} 已完成', { op })}`,
      silent: true,
    }).show()
  }
}
