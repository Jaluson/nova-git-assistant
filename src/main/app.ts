import { join } from 'node:path'
import { app, BrowserWindow, dialog, Menu, session } from 'electron'
import { visitRepo } from '../shared/repos'
import { logger, setLogger, setStore, store, tasks, win } from './context'
import { registerManage } from './ipc/manage'
import { registerRun } from './ipc/run'
import { registerWindow } from './ipc/window'
import { mt, setMainLang } from './lang'
import { createLogger } from './logging'
import { syncShell } from './shell'
import { Store } from './store'
import { create } from './window'

/** Repository id a jump list entry or second launch asked for. */
const visitArg = (argv: string[]) => argv.find((a) => a.startsWith('--visit='))?.slice(8)
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_event, argv) => {
    if (win && !win.isDestroyed()) {
      win.restore()
      win.focus()
      const wanted = visitArg(argv)
      if (wanted && store.value.repos.some((r) => r.id === wanted))
        void store
          .update((v) => visitRepo(v, wanted, Date.now()))
          .then(() => {
            syncShell()
            win.webContents.send('shortcut', 'reload')
          })
    }
  })
  app
    .whenReady()
    .then(async () => {
      if (process.platform === 'win32') app.setAppUserModelId('dev.novagit.assistant')
      Menu.setApplicationMenu(null)
      session.defaultSession.setPermissionRequestHandler((w, p, done) =>
        done(p === 'clipboard-sanitized-write' && w === win?.webContents),
      )
      session.defaultSession.setPermissionCheckHandler(
        (w, p) => p === 'clipboard-sanitized-write' && w === win?.webContents,
      )
      setStore(new Store(join(app.getPath('userData'), 'nova.json')))
      setLogger(createLogger(app.getPath('logs')))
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
      create()
      syncShell()
      app.on('activate', () => {
        if (!BrowserWindow.getAllWindows().length) create()
      })
    })
    .catch((e) => {
      dialog.showErrorBox(mt('启动失败'), String(e))
      app.quit()
    })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
