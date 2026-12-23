import { lstat, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Status } from '../shared/ipc'
import { store, win } from './context'
import { Git, redact } from './git'
import { fileIn } from './git/files'
import { samePath, within } from './platform'

/** What `git --version` said last, and what to tell the user when it said nothing. */
export let version = ''
export let warning = ''
/** After the user chose another Git program that answers. */
export const setVersion = (value: string) => {
  version = value
  warning = ''
}
/**
 * Forwards Git progress to the window. Percentage lines arrive by the hundred, so they are
 * coalesced to one per 100 ms; other lines go out at once, after any pending percentage line.
 */
export function service(id: string, signal: AbortSignal, binary = store.value.git) {
  let pending: string | undefined
  let timer: NodeJS.Timeout | undefined
  const send = (line: string) => {
    if (!win.isDestroyed()) win.webContents.send('progress', id, line)
  }
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (pending !== undefined) send(pending)
    pending = undefined
  }
  return new Git(binary || 'git', signal, (raw) => {
    const line = redact(raw)
    const percent = /(\d{1,3})%/.exec(line)?.[1]
    if (percent && !win.isDestroyed() && id) win.setProgressBar(Math.min(1, Number(percent) / 100))
    if (!percent) {
      flush()
      return send(line)
    }
    pending = line
    timer ??= setTimeout(flush, 100)
  })
}
/** Lock keys by repository path: the common Git directory, which all worktrees of a repository share. */
const commonDirs = new Map<string, string>()
export async function lockKey(id: string, path: string) {
  const known = commonDirs.get(path)
  if (known) return known
  try {
    const { common } = await service(id, new AbortController().signal).gitDirs(path)
    const real = await realpath(common)
    const key = 'git:' + (process.platform === 'win32' ? real.toLowerCase() : real)
    commonDirs.set(path, key)
    return key
  } catch {
    return id
  }
}
export async function checkRoot(git: Git, path: string) {
  if (!samePath(await realpath(path), path) || !samePath(await realpath(await git.root(path)), path))
    throw Error('仓库位置已变化，请重新定位')
}
export async function detect(binary: string) {
  try {
    version = await service('', new AbortController().signal, binary).version()
    warning = ''
  } catch (e) {
    version = ''
    warning =
      '找不到可用的 Git。请安装 Git for Windows（git-scm.com）或在设置中选择 git.exe。' + redact(String(e))
  }
}
/** Registered repositories whose folder is gone or is not a repository root any more. */
export async function missingRepos() {
  const checks = await Promise.all(
    store.value.repos.map(async (r) => {
      try {
        if (!(await stat(r.path)).isDirectory()) return r.id
        // A worktree has a .git file instead of a folder; either is fine.
        await lstat(join(r.path, '.git'))
        return ''
      } catch {
        return r.id
      }
    }),
  )
  return checks.filter(Boolean)
}
/** Reads the status, which is the one thing this command answers with. */
export const readStatus = async (git: Git, path: string, cached = false) => (await git.execute(path, { op: 'status', cached })) as Status
/** The real path of an existing file of a working tree; anything outside it or a folder is refused. */
export async function existingFile(root: string, path: string) {
  const file = await realpath(await fileIn(root, path)).catch((e: NodeJS.ErrnoException) => {
    throw e.code ? Error('文件在工作区中不存在') : e
  })
  // The file itself may be a link that leads out.
  if (!within(await realpath(root), file) || (await lstat(file)).isDirectory()) throw Error('无效的文件路径')
  return file
}
