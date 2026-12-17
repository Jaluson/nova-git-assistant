import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { API, TaskInfo } from '../shared/ipc'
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
  cancelTask: (task) => ipcRenderer.invoke('cancelTask', task),
  approvePush: (pushes) => ipcRenderer.invoke('approvePush', pushes),
  onTasks(fn) {
    const listener = (_: unknown, tasks: TaskInfo[]) => fn(tasks)
    ipcRenderer.on('tasks', listener)
    // Tasks that started before the window subscribed.
    void ipcRenderer.invoke('tasks').then(fn, () => {})
    return () => {
      ipcRenderer.removeListener('tasks', listener)
    }
  },
  progress(fn) {
    const listener = (_: unknown, id: string, line: string) => fn(id, line)
    ipcRenderer.on('progress', listener)
    return () => {
      ipcRenderer.removeListener('progress', listener)
    }
  },
  onShortcut(fn) {
    const listener = (_: unknown, name: 'refresh' | 'reload') => fn(name)
    ipcRenderer.on('shortcut', listener)
    return () => {
      ipcRenderer.removeListener('shortcut', listener)
    }
  },
  onChanged(fn) {
    const listener = (_: unknown, id: string) => fn(id)
    ipcRenderer.on('changed', listener)
    return () => {
      ipcRenderer.removeListener('changed', listener)
    }
  },
  pathFor: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  setBadge: (count) => ipcRenderer.invoke('badge', count),
  onBeforeClose(fn) {
    const listener = () => fn(() => ipcRenderer.send('close-ready'))
    ipcRenderer.on('before-close', listener)
    return () => {
      ipcRenderer.removeListener('before-close', listener)
    }
  },
  logError: (message) => ipcRenderer.send('log-error', String(message).slice(0, 4000)),
}
contextBridge.exposeInMainWorld('nova', api)
