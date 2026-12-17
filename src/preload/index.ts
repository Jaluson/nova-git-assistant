import { contextBridge, ipcRenderer } from 'electron'
import type { API } from '../shared/ipc'
const api: API = {
  windowControl: (op) => ipcRenderer.invoke('window', op),
  isMaximized: () => ipcRenderer.invoke('window', 'isMaximized'),
  onMaximized(fn) {
    const listener = (_: unknown, maximized: boolean) => fn(maximized)
    ipcRenderer.on('maximized', listener)
    return () => {
      ipcRenderer.removeListener('maximized', listener)
    }
  },
  manage: (a) => ipcRenderer.invoke('manage', a),
  run: (id, c) => ipcRenderer.invoke('git', id, c),
  cancel: (id) => ipcRenderer.invoke('cancel', id),
  progress(fn) {
    const listener = (_: unknown, id: string, line: string) => fn(id, line)
    ipcRenderer.on('progress', listener)
    return () => {
      ipcRenderer.removeListener('progress', listener)
    }
  },
  onShortcut(fn) {
    const listener = (_: unknown, name: 'refresh') => fn(name)
    ipcRenderer.on('shortcut', listener)
    return () => {
      ipcRenderer.removeListener('shortcut', listener)
    }
  },
}
contextBridge.exposeInMainWorld('nova', api)
