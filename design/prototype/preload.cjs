const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('shell', { win: (what) => ipcRenderer.send('win', String(what)) })
