import { dialog, shell, type BrowserWindow } from 'electron'
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
export function samePath(a: string, b: string) {
  return relative(a, b) === ''
}
/** Whether `child` is `parent` or somewhere inside it. */
export function within(parent: string, child: string) {
  const r = relative(parent, child)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}
export async function choose(win: BrowserWindow, title: string, exe = false) {
  const result = await dialog.showOpenDialog(win, {
    title,
    properties: exe ? ['openFile'] : ['openDirectory', 'createDirectory'],
  })
  if (result.canceled) return
  const path = await realpath(result.filePaths[0])
  if (exe && basename(path).toLowerCase() !== (process.platform === 'win32' ? 'git.exe' : 'git'))
    throw Error('请选择 Git 可执行文件')
  return path
}
export async function reveal(path: string) {
  const error = await shell.openPath(path)
  if (error) throw Error(error)
}
export function revealItem(path: string) {
  shell.showItemInFolder(path)
}
export async function confirm(win: BrowserWindow, message: string, detail: string) {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['取消', '确认'],
    defaultId: 0,
    cancelId: 0,
    message,
    detail,
  })
  if (response !== 1) throw Error('操作已取消')
}
