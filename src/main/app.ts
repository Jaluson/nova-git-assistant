import { join } from 'node:path'
import { app, BrowserWindow, dialog, Menu, session } from 'electron'
import { visitRepo } from '../shared/repos'
import { appId, logger, setLogger, setStore, store, tasks, win } from './context'
import { registerAi } from './ipc/ai'
import { registerManage } from './ipc/manage'
import { registerRun } from './ipc/run'
import { registerWindow } from './ipc/window'
import { mt, setMainLang } from './lang'
import { syncMcp } from './mcp'
import { createLogger } from './logging'
import { usePortableData } from './platform/portable'
import { syncShell } from './shell'
import { showRepo } from './show'
import { Store } from './store'
import { createTray } from './tray'
import { create, quitting } from './window'

/** Repository id a jump list entry or second launch asked for. */
const visitArg = (argv: string[]) => argv.find((a) => a.startsWith('--visit='))?.slice(8)
// Before the lock, which belongs to the data folder.
const portableProblem = usePortableData()
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_event, argv) => {
    if (win && !win.isDestroyed()) void showRepo(visitArg(argv))
  })
  app
    .whenReady()
    .then(async () => {
      if (process.platform === 'win32') app.setAppUserModelId(appId)
      Menu.setApplicationMenu(null)
      session.defaultSession.setPermissionRequestHandler((w, p, done) =>
        done(p === 'clipboard-sanitized-write' && w === win?.webContents),
      )
      session.defaultSession.setPermissionCheckHandler(
        (w, p) => p === 'clipboard-sanitized-write' && w === win?.webContents,
      )
      setStore(new Store(join(app.getPath('userData'), 'nova.json')))
      setLogger(createLogger(app.getPath('logs')))
      if (portableProblem) void logger.write('main', portableProblem)
      process.on('uncaughtException', (e) => void logger.write('main', String(e?.stack ?? e)))
      process.on('unhandledRejection', (e) => void logger.write('main', String((e as Error)?.stack ?? e)))
      await store.load()
      setMainLang(store.value.prefs)
      const wanted = visitArg(process.argv)
      if (wanted && store.value.repos.some((r) => r.id === wanted))
        await store.update((v) => visitRepo(v, wanted, Date.now()))
      tasks.subscribe((list) => {
        if (win && !win.isDestroyed()) win.webContents.send('tasks', list)
      })
      registerWindow()
      registerManage()
      registerRun()
      registerAi()
      create()
      createTray()
      void syncMcp().catch((e) => void logger.write('main', String(e)))
      syncShell()
      app.on('activate', () => {
        if (!BrowserWindow.getAllWindows().length) create()
      })
    })
    .catch((e) => {
      dialog.showErrorBox(mt('启动失败'), String(e))
      app.quit()
    })
  // Quitting from the tray, by the system or a script: the window closes for good instead of going to the tray.
  app.on('before-quit', () => quitting(true))
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
