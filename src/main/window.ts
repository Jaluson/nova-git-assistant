import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, screen } from 'electron'
import { appIcon, logger, page, setWindow, store, tasks, win } from './context'
import { ask, askMore, askReload, pageGone } from './platform'
import { setRelaunch } from './platform/portable'
import { request, showWindow } from './show'
import { inTray } from './tray'
import { stopWatching, tellUnseen } from './watchers'

let leaving = false
/** The window is closing for good, not into the tray. */
export const quitting = (value: boolean) => (leaving = value)
/** Whether this system can draw Mica and Acrylic behind a window: Windows 11 22H2 and later. */
export const materialsSupported = () =>
  process.platform === 'win32' && Number(process.getSystemVersion().split('.')[2]) >= 22621
/** The material chosen in Settings, if this system has it. */
function material() {
  const chosen = store.value.prefs.material
  return chosen !== 'solid' && materialsSupported() ? chosen : undefined
}
/** What Windows is asked for. Mica is asked for in its stronger kind (Mica Alt): the plain one can hardly be told from a solid ground. */
const ofWindows = (chosen: ReturnType<typeof material>) => (chosen === 'mica' ? 'tabbed' : (chosen ?? 'none'))
/** The material the window was last given: setting it again on every saved preference is not needed. */
let applied: ReturnType<typeof material>
/** What the window has behind its page follows the preferences: the theme and the material. */
export function applyTheme() {
  followTheme()
  if (!win || win.isDestroyed()) return
  const next = material()
  if (next !== applied) win.setBackgroundMaterial(ofWindows((applied = next)))
  win.setBackgroundColor(desk(store.value.prefs.theme))
}
/** The start screen, the menus of text fields and the system's own dialogs then have the theme of the app. */
function followTheme() {
  if (nativeTheme.themeSource !== store.value.prefs.theme) nativeTheme.themeSource = store.value.prefs.theme
}
/** The colour of the window itself, seen before the first paint. A material shows only through a window with none. */
function desk(theme: 'system' | 'light' | 'dark') {
  if (material()) return '#00000000'
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)
  return dark ? '#141518' : '#eceef2'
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
  followTheme()
  applied = material()
  setWindow(
    new BrowserWindow({
      width,
      height,
      ...placement(),
      minWidth: 760,
      minHeight: 510,
      frame: false,
      // Without this a dark theme flashes white until the page paints.
      backgroundColor: desk(store.value.prefs.theme),
      ...(applied && { backgroundMaterial: ofWindows(applied) }),
      icon: appIcon,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        // No red waves under commit messages and branch names, as a web page has them.
        spellcheck: false,
      },
    }),
  )
  setRelaunch(win)
  // With the theme following the system, the window's own colour has to change along with the page's.
  nativeTheme.on('updated', applyTheme)
  win.on('closed', () => nativeTheme.off('updated', applyTheme))
  /** The box asking about a page that hangs, while it is open. */
  let hung: AbortController | undefined
  const dropHung = () => {
    hung?.abort()
    hung = undefined
  }
  // A crashed renderer leaves a blank window; reload it, but stop after three crashes a minute.
  let crashes: number[] = []
  win.webContents.on('render-process-gone', (_e, details) => {
    void logger.write('main', `renderer gone: ${details.reason} (exit code ${details.exitCode})`)
    // The page it asked about is gone; an answer must not end the one loaded next.
    dropHung()
    if (details.reason === 'clean-exit' || win.isDestroyed()) return
    const now = Date.now()
    crashes = [...crashes.filter((t) => now - t < 60000), now]
    if (crashes.length <= 3) win.webContents.reload()
  })
  win.on('unresponsive', () => {
    if (hung) return
    const box = (hung = new AbortController())
    void logger.write('main', 'renderer unresponsive')
    void askReload(win, box.signal)
      .then((reload) => {
        // A hung page cannot reload itself: it is ended, and loaded again as after a crash.
        if (reload && !box.signal.aborted && !win.isDestroyed()) win.webContents.forcefullyCrashRenderer()
      })
      .catch((e) => logger.write('main', 'could not ask about the hung page: ' + String(e)))
      .finally(() => {
        if (hung === box) hung = undefined
      })
  })
  win.on('responsive', dropHung)
  // No window menu of Windows, neither on a right click in a drag region (the title bar, with its logo)
  // nor on Alt+Space: the title bar has its own window buttons.
  win.on('system-context-menu', (e) => e.preventDefault())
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
      request('refresh')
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
  win.on('show', tellUnseen)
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
  // Shutting the computer down closes the window too. Not on 'query-session-end': that shutdown may still be called off.
  win.on('session-end', () => quitting(true))
  /** Asks once what closing means; the answer can be kept. */
  const askClose = async () => {
    if (asking) return
    asking = true
    const answer = await askMore(win, {
      message: '关闭窗口后要继续在后台运行吗？',
      detail: '收到托盘后，自动获取和正在进行的任务会继续；点托盘图标可以回到窗口。',
      ok: '收到托盘',
      other: '退出应用',
      remember: '记住选择，以后可在设置里更改',
    })
    asking = false
    if (win.isDestroyed()) return
    // Quitting may have been asked for meanwhile, in the tray; this answer is the later word.
    if (!answer.ok || !answer.other) quitting(false)
    if (!answer.ok) return
    if (answer.remember) {
      await store.update((v) => (v.prefs.closeAction = answer.other ? 'quit' : 'tray')).catch(() => undefined)
      request('reload')
    }
    if (!answer.other) return win.hide()
    quitting(true)
    win.close()
  }
  win.on('close', (e) => {
    if (closing) return
    e.preventDefault()
    const { closeAction } = store.value.prefs
    // A page that crashed cannot be asked, and a window without a page is of no use in the tray.
    if (!leaving && closeAction !== 'quit' && inTray() && !win.webContents.isCrashed()) {
      if (closeAction === 'tray') win.hide()
      else void askClose()
      return
    }
    if (tasks.writing) {
      if (asking) return
      asking = true
      // Quitting from the tray: the question needs the window.
      if (!win.isVisible()) showWindow()
      void ask(win, {
        message: '仍有 Git 操作在进行',
        detail: '直接退出可能让操作停在中途。取消任务不会回滚已经发生的 Git 更改。',
        ok: '取消任务并退出',
        cancel: '继续等待',
        danger: true,
      }).then((quit) => {
        asking = false
        if (!quit) return quitting(false)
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
    stopWatching()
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
          else quitting(false)
        })
      })
  })
  void win.loadURL(page)
}
