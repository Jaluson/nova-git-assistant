import { Notification } from 'electron'
import { store, win } from './context'
import { mt } from './lang'
import { request, showRepo } from './show'

const notices = new Set<Notification>()
/** Notices kept at most; the oldest is let go first. */
const KEPT = 30

/** Clears the taskbar progress; a long task that ended in the background gets a flash and a notice. */
export function finished(id: string, op: string, started: number, error: unknown) {
  if (win.isDestroyed()) return
  if (error) {
    win.setProgressBar(1, { mode: 'error' })
    setTimeout(() => !win.isDestroyed() && win.setProgressBar(-1), 1500)
  } else win.setProgressBar(-1)
  if ((win.isFocused() && win.isVisible()) || Date.now() - started < 3000 || !store.value.prefs.notify) return
  win.flashFrame(true)
  if (Notification.isSupported()) {
    const name = store.value.repos.find((r) => r.id === id)?.name ?? ''
    const notice = new Notification({
      title: mt('Nova-Git 助手'),
      body: `${name} · ${mt(error ? '{op} 失败' : '{op} 已完成', { op })}`,
      silent: true,
    })
    // The notice may outlive this call by hours: held until it is gone, or a click on it would find nobody.
    notices.add(notice)
    if (notices.size > KEPT) notices.delete(notices.values().next().value!)
    // One that timed out only slid away: it waits in the Action Center and can still be clicked there.
    notice.on('close', ({ reason }) => reason !== 'timedOut' && notices.delete(notice))
    notice.on('click', () => {
      notices.delete(notice)
      void showRepo(id).then(() => error && request('log'))
    })
    notice.show()
  }
}
