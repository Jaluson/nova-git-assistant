// Look-and-motion prototype: a window of its own, with sample data. It does not touch Git or the app's settings.
const { app, BrowserWindow, ipcMain, Menu } = require('electron')
const { join } = require('node:path')
app.setPath('userData', process.env.NOVA_PROTO_DATA || join(app.getPath('temp'), 'nova-prototype'))
app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, frame: false, show: false,
    title: 'Nova-Git 原型', backgroundColor: '#e4ebec', icon: join(__dirname, '../../build/icon.ico'),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  })
  win.webContents.on('will-navigate', (e) => { if (e.url !== win.webContents.getURL()) e.preventDefault() })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  ipcMain.on('win', (_e, what) => {
    if (what === 'close') win.close()
    if (what === 'min') win.minimize()
    if (what === 'max') win.isMaximized() ? win.unmaximize() : win.maximize()
    if (what === 'desktop') { win.setBackgroundColor('#00000000'); win.setBackgroundMaterial('acrylic') }
    if (what === 'picture') { win.setBackgroundMaterial('none'); win.setBackgroundColor('#e4ebec') }
  })
  win.once('ready-to-show', () => win.show())
  void win.loadFile(join(__dirname, 'index.html'))
})
app.on('window-all-closed', () => app.quit())
