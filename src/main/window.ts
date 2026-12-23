import { release } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, screen } from 'electron'
import { logger, page, setWindow, store, tasks, win } from './context'
import { ask, pageGone } from './platform'
import { watcher } from './watchers'

/**
 * Mica is drawn only on Windows 11 (build 22000 and later). Elsewhere the window keeps its opaque
 * colour, so a transparent background never shows through on an older system.
 */
export function micaSupported() {
  return process.platform === 'win32' && Number(release().split('.')[2]) >= 22000
}
function micaOn(mica: boolean) {
  return mica && micaSupported()
}
/** Mica backdrop and the matching opaque background color before first paint. */
export function applyBackdrop() {
  if (!win || win.isDestroyed()) return
  const { theme, mica: wanted } = store.value.prefs
  const mica = micaOn(wanted)
  if (process.platform === 'win32') {
    try {
      win.setBackgroundMaterial(mica ? 'mica' : 'none')
    } catch {
      // Older Windows builds have no backdrop material.
    }
  }
  win.setBackgroundColor(mica ? '#00000000' : desk(theme))
}
function desk(theme: 'system' | 'light' | 'dark') {
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)
  return dark ? '#252525' : '#f3f3f3'
}
/** Saved window position, if it still lies on a connected display. */
function placement() {
  const { x, y, width } = store.value
  if (x === undefined || y === undefined) return {}
  const visible = screen.getAllDisplays().some(({ workArea: a }) =>
    x + width > a.x + 80 && x < a.x + a.width - 80 && y >= a.y - 8 && y < a.y + a.height - 80,
  )
  return visible ? { x, y } : {}
}
export function create() {
  const { width, height, maximized } = store.value
  setWindow(
    new BrowserWindow({
      width,
      height,
      ...placement(),
      minWidth: 760,
      minHeight: 510,
      frame: false,
      // Without this a dark theme flashes white until the page paints.
      backgroundColor: micaOn(store.value.prefs.mica) ? '#00000000' : desk(store.value.prefs.theme),
      ...(micaOn(store.value.prefs.mica) && { backgroundMaterial: 'mica' as const }),
      // Windows taskbar icons render best from ICO; other platforms keep the PNG.
      icon: join(__dirname, process.platform === 'win32' ? '../../build/icon.ico' : '../../build/icon.png'),
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    }),
  )
  // A crashed renderer leaves a blank window; reload it, but stop after three crashes a minute.
  let crashes: number[] = []
  win.webContents.on('render-process-gone', (_e, details) => {
    void logger.write('main', `renderer gone: ${details.reason} (exit code ${details.exitCode})`)
    if (details.reason === 'clean-exit' || win.isDestroyed()) return
    const now = Date.now()
    crashes = [...crashes.filter((t) => now - t < 60000), now]
    if (crashes.length <= 3) win.webContents.reload()
  })
  win.on('maximize', () => win.webContents.send('maximized', true))
  win.on('unmaximize', () => win.webContents.send('maximized', false))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('before-input-event', (e, k) => {
    // Reload keys never reach the page; forward them as the app's own refresh shortcut.
    if (
      k.type === 'keyDown' &&
      !k.alt &&
      !k.shift &&
      (k.key === 'F5' || ((k.control || k.meta) && k.key.toLowerCase() === 'r'))
    )
      win.webContents.send('shortcut', 'refresh')
    if (
      ((k.control || k.meta) && ['r', 's', 'p', '+', '-', '=', '0'].includes(k.key.toLowerCase())) ||
      k.key === 'F5'
    )
      e.preventDefault()
    if (!app.isPackaged && k.key === 'F12' && k.type === 'keyDown') win.webContents.toggleDevTools()
  })
  win.webContents.on('context-menu', (_, params) => {
    if (params.isEditable || params.selectionText)
      Menu.buildFromTemplate(
        params.isEditable
          ? [
              { role: 'undo' },
              { role: 'redo' },
              { role: 'cut' },
              { role: 'copy' },
              { role: 'paste' },
              { role: 'selectAll' },
            ]
          : [{ role: 'copy' }],
      ).popup({ window: win })
  })
  win.once('ready-to-show', () => {
    if (maximized) win.maximize()
    win.show()
  })
  win.on('focus', () => win.flashFrame(false))
  // A page that reloads, or a window that goes away, can no longer answer the questions it was asked.
  win.webContents.on('did-start-loading', () => pageGone(win))
  win.on('closed', () => pageGone(win))
  let closing = false
  // Closes for real, without asking again: the user has already chosen to quit.
  const forceClose = () => {
    closing = true
    win.close()
  }
  // One question about running writes at a time: a close asked again while it is open waits for it.
  let asking = false
  win.on('close', (e) => {
    if (closing) return
    e.preventDefault()
    if (tasks.writing) {
      if (asking) return
      asking = true
      void ask(win, {
        message: '仍有 Git 操作在进行',
        detail: '直接退出可能让操作停在中途。取消任务不会回滚已经发生的 Git 更改。',
        ok: '取消任务并退出',
        cancel: '继续等待',
        danger: true,
      }).then((quit) => {
        asking = false
        if (!quit) return
        tasks.cancel()
        // Give the cancelled processes a moment to end, then close for real. The user has already
        // chosen to quit, so the forced close must not ask the same question again.
        const deadline = Date.now() + 5000
        const retry = () => {
          if (win.isDestroyed()) return
          if (tasks.writing && Date.now() <= deadline) {
            setTimeout(retry, 100)
            return
          }
          forceClose()
        }
        setTimeout(retry, 100)
      })
      return
    }
    // Let the page write preferences it still holds back (they are saved a moment after a change).
    const settled = new Promise<void>((resolve) => {
      const ready = () => {
        clearTimeout(timer)
        ipcMain.removeListener('close-ready', ready)
        resolve()
      }
      const timer = setTimeout(ready, 1500)
      ipcMain.on('close-ready', ready)
      win.webContents.send('before-close')
    })
    const { x, y, width, height } = win.getNormalBounds()
    const isMaximized = win.isMaximized()
    watcher.stop()
    tasks.cancel()
    settled
      .then(() =>
        store.update((v) => Object.assign(v, { x, y, width, height, maximized: isMaximized })),
      )
      .then(forceClose)
      .catch((err) => {
        void ask(win, {
          message: '保存失败：' + String(err),
          ok: '不保存并退出',
          cancel: '返回重试',
          danger: true,
        }).then((quit) => {
          if (quit) forceClose()
        })
      })
  })
  void win.loadURL(page)
}
