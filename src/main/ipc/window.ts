import { askReply } from '../../shared/ipc'
import { logger, win } from '../context'
import { mt } from '../lang'
import { reply } from '../platform'
import { badgeIcon } from '../shell'
import { handle, listen } from './channel'

export function registerWindow() {
  handle('window', async (op) => {
    switch (op) {
      case 'isMaximized':
        return win.isMaximized()
      case 'toggleMaximize':
        return win.isMaximized() ? win.unmaximize() : win.maximize()
      case 'minimize':
        return win.minimize()
      case 'close':
        return win.close()
      default:
        throw Error('无效窗口操作')
    }
  })
  handle('badge', async (count) => {
    if (typeof count !== 'number' || process.platform !== 'win32') return
    win.setOverlayIcon(count > 0 ? badgeIcon() : null, count > 0 ? mt('{count} 个未提交的改动', { count }) : '')
  })
  listen('log-error', (message) => {
    if (typeof message === 'string') void logger.write('renderer', message)
  })
  handle('ask-reply', async (raw) => {
    const r = askReply.safeParse(raw)
    if (!r.success) throw Error('无效询问回复')
    return reply(win, r.data.id, r.data.ok)
  })
}
