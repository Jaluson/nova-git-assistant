import { spawn } from 'node:child_process'
import { lstat, stat } from 'node:fs/promises'
import { join } from 'node:path'

// Starting other programs on a repository: always a known absolute path with an argument array, never a shell.

/** Starts a program that outlives the app, and waits until it is running. */
function start(program: string, args: string[], cwd: string): Promise<void> {
  const env = { ...process.env }
  // Set for the app's own helpers; an Electron-based editor would start as plain Node with it.
  delete env.ELECTRON_RUN_AS_NODE
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env, shell: false, detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
/** Whether a file is there. App execution aliases (wt.exe) cannot be followed, so the entry itself counts. */
const present = async (path: string) => !!(await lstat(path).catch(() => undefined))

/** Where VS Code is usually installed, if it is. */
export async function findEditor(): Promise<string | undefined> {
  const { LOCALAPPDATA, ProgramFiles } = process.env
  const places = [LOCALAPPDATA && join(LOCALAPPDATA, 'Programs'), ProgramFiles].filter((p) => !!p) as string[]
  for (const place of places) {
    const path = join(place, 'Microsoft VS Code', 'Code.exe')
    if (await present(path)) return path
  }
  return undefined
}
/** Only a program Windows starts by itself: a script would need a shell. */
export async function checkEditor(path: string) {
  if (process.platform === 'win32' && !/\.exe$/i.test(path)) throw Error('请选择 .exe 程序')
  if (!(await stat(path).catch(() => undefined))?.isFile()) throw Error('外部编辑器不存在，请在设置中重新选择')
}
export async function openEditor(editor: string, target: string, cwd: string) {
  await checkEditor(editor)
  await start(editor, [target], cwd)
}

/** Windows Terminal when installed, else a PowerShell window. The folder is only ever the working directory. */
export async function openTerminal(cwd: string) {
  if (process.platform !== 'win32') throw Error('目前只支持在 Windows 上打开终端')
  const { LOCALAPPDATA, SystemRoot = 'C:\\Windows' } = process.env
  const terminal = LOCALAPPDATA && join(LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe')
  // "." is resolved against the working directory; a path here could be read as several commands (";").
  if (terminal && (await present(terminal))) return start(terminal, ['-d', '.'], cwd)
  const system = join(SystemRoot, 'System32')
  // PowerShell started directly gets no console and ends at once; `start` gives it a window. Every argument is fixed.
  return start(join(system, 'cmd.exe'), ['/d', '/c', 'start', '', join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')], cwd)
}
