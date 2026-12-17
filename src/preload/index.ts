import { contextBridge, ipcRenderer } from 'electron'
import type { API } from '../shared/ipc'
const api: API = {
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
}
contextBridge.exposeInMainWorld('nova', api)
