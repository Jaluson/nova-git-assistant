import { app, BrowserWindow, dialog, ipcMain, Menu, session, type IpcMainInvokeEvent } from 'electron'
import { basename, isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { lstat, realpath, readdir, stat } from 'node:fs/promises'
import { action, command, type Action, type State } from '../shared/ipc'
import { Git, redact } from './git'
import { Store } from './store'
import { Tasks, verifySource } from './guard'
import { choose, confirm, reveal, revealItem, samePath } from './platform'

const tasks = new Tasks()
let win: BrowserWindow,
  store: Store,
  version = '',
  warning = ''
const page = new URL(
  (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
    pathToFileURL(join(__dirname, '../renderer/index.html')).href,
).href
function service(id: string, signal: AbortSignal, binary = store.value.git) {
  return new Git(binary || 'git', signal, (line) => {
    if (!win.isDestroyed()) win.webContents.send('progress', id, redact(line))
  })
}
function repository(id: string) {
  const repo = store.value.repos.find((r) => r.id === id)
  if (!repo) throw Error('仓库未注册')
  return repo
}
async function checkRoot(git: Git, path: string) {
  if (!samePath(await realpath(path), path) || !samePath(await realpath(await git.root(path)), path))
    throw Error('仓库位置已变化，请重新定位')
}
async function detect(binary: string) {
  try {
    version = await service('', new AbortController().signal, binary).version()
    warning = ''
  } catch (e) {
    version = ''
    warning =
      '找不到可用的 Git。请安装 Git for Windows（git-scm.com）或在设置中选择 git.exe。' + redact(String(e))
  }
}
async function manage(a: Action): Promise<State> {
  if (a.op === 'load') await detect(store.value.git)
  if (a.op === 'prefs') await store.update((v) => Object.assign(v.prefs, a.prefs))
  if (a.op === 'chooseGit' || a.op === 'resetGit') {
    const path = a.op === 'chooseGit' ? await choose(win, '选择受信任的 Git 程序', true) : ''
    if (path !== undefined) {
      if (path) await confirm(win, '允许执行此程序作为 Git？', path)
      const next = await service('', new AbortController().signal, path).version()
      await store.update((v) => {
        v.git = path
      })
      version = next
      warning = ''
    }
  }
  if (a.op === 'open') {
    const path = repository(a.id).path
    if (!(await stat(path)).isDirectory()) throw Error('目录不可用')
    await reveal(path)
  }
  if (a.op === 'revealFile') {
    // Shows the file selected in Explorer; never opens or runs it.
    const root = repository(a.id).path
    if (/^[\\/]|^[a-z]:|(^|[\\/])\.\.([\\/]|$)/i.test(a.path)) throw Error('无效的文件路径')
    const file = await realpath(join(root, a.path)).catch(() => {
      throw Error('文件在工作区中不存在')
    })
    const inside = relative(await realpath(root), file)
    if (!inside || inside.startsWith('..') || isAbsolute(inside) || (await lstat(file)).isDirectory())
      throw Error('无效的文件路径')
    revealItem(file)
  }
  if (a.op === 'visit' || a.op === 'star' || a.op === 'forget') {
    repository(a.id)
    await store.update((v) => {
      const i = v.repos.findIndex((r) => r.id === a.id)
      if (i < 0) throw Error('仓库已移除')
      if (a.op === 'star') v.repos[i].star = !v.repos[i].star
      else {
        const [r] = v.repos.splice(i, 1)
        if (a.op === 'visit') v.repos.unshift(r)
      }
    })
  }
  if (a.op === 'add' || a.op === 'init' || a.op === 'clone' || a.op === 'locate') {
    const path = await choose(
      win,
      {
        add: '选择可信的本地 Git 仓库',
        init: '选择要初始化的目录',
        clone: '选择空的克隆目标目录',
        locate: '重新选择仓库目录',
      }[a.op],
    )
    if (path)
      await tasks.run('', true, async (signal) => {
        const git = service('', signal)
        if (a.op === 'clone') {
          if ((await readdir(path)).length) throw Error('克隆目标必须为空目录')
          await git.clone(a.url, path)
        }
        if (a.op === 'init') {
          if ((await readdir(path)).includes('.git')) throw Error('该目录已包含 .git，请直接添加')
          await confirm(win, '在此目录初始化 Git 仓库？', path)
          await git.init(path)
        }
        const root = await realpath(await git.root(path))
        if (!samePath(root, path)) throw Error(`请选择仓库根目录：${root}`)
        await store.update((v) => {
          const existing = v.repos.find((r) => samePath(r.path, root))
          const prior = a.op === 'locate' ? repository(a.id) : existing
          if (existing && existing.id !== prior?.id) throw Error('此仓库已存在')
          const id = prior?.id ?? randomUUID()
          v.repos = v.repos.filter((r) => r.id !== id)
          v.repos.unshift({ id, name: basename(root) || root, path: root, star: prior?.star ?? false })
        })
      })
  }
  return { ...store.value, version, warning: [warning, store.warning].filter(Boolean).join('\n') }
}
function handle(channel: string, fn: (...args: unknown[]) => Promise<unknown>) {
  ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      verifySource(
        e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame,
        e.senderFrame?.url ?? '',
        page,
      )
      return await fn(...args)
    } catch (e) {
      throw Error(redact(e instanceof Error ? e.message : String(e)).slice(0, 6000), { cause: e })
    }
  })
}
function register() {
  handle('window', async (op) => {
    switch (op) {
      case 'isMaximized':
        return win.isMaximized()
      case 'toggleMaximize':
        return win.isMaximized() ? win.unmaximize() : win.maximize()
      case 'minimize':
        return win.minimize()
      case 'close':
        return win.close()
      default:
        throw Error('无效窗口操作')
    }
  })
  handle('manage', async (raw) => {
    const a = action.safeParse(raw)
    if (!a.success) throw Error('无效设置请求')
    return manage(a.data)
  })
  handle('cancel', async (id) => {
    if (typeof id !== 'string') throw Error('无效任务')
    if (id) repository(id)
    tasks.cancel(id)
  })
  handle('git', async (id, raw) => {
    const parsed = command.safeParse(raw)
    if (typeof id !== 'string' || !parsed.success) throw Error('无效 Git 请求')
    const c = parsed.data
    const { path } = repository(id)
    const write = !['status', 'diff', 'history', 'detail', 'blob'].includes(c.op)
    return tasks.run(id, write, async (signal) => {
      const git = service(id, signal)
      await checkRoot(git, path)
      if (c.op === 'discard')
        await confirm(win, '丢弃以下文件的未暂存修改？无法撤销。', [path, ...c.files].join('\n'))
      if (c.op === 'delete' || c.op === 'removeRemote' || c.op === 'tagDelete')
        await confirm(
          win,
          { delete: '删除本地分支？', removeRemote: '移除远程配置和跟踪引用？', tagDelete: '删除本地标签？' }[
            c.op
          ],
          path + '\n' + c.name,
        )
      if (c.op === 'stashDrop')
        await confirm(win, '删除这条储藏？无法撤销。', `${path}\nstash@{${c.index}}`)
      if (c.op === 'undoCommit')
        await confirm(
          win,
          '撤销最近一次提交？',
          `${path}\n${c.hash.slice(0, 8)}\n提交内的更改会保留在暂存区。`,
        )
      if (c.op === 'pushTag')
        await confirm(win, '推送标签到远程？', `${path}\n${c.name} → ${c.remote}`)
      if (c.op === 'push') {
        const before = await git.execute(path, { op: 'status' })
        if (typeof before !== 'object' || !('branch' in before) || before.detached)
          throw Error('请先切换到本地分支')
        const target = before.upstream.startsWith(c.remote + '/')
          ? before.upstream
          : c.remote + '/' + before.branch
        await confirm(
          win,
          '推送当前分支？',
          [path, before.branch + ' → ' + target, before.upstream ? '' : '首次推送将设置上游。'].join('\n'),
        )
        const now = await git.execute(path, { op: 'status' })
        if (
          typeof now !== 'object' ||
          !('branch' in now) ||
          now.head !== before.head ||
          now.branch !== before.branch ||
          now.upstream !== before.upstream
        )
          throw Error('分支状态已变化，请重新确认')
      }
      if (write) {
        signal.throwIfAborted()
        if (repository(id).path !== path) throw Error('仓库已切换')
        await checkRoot(git, path)
      }
      const result = await git.execute(path, c)
      if (
        c.op === 'diff' &&
        typeof result === 'string' &&
        (result.length > 2000000 || result.split('\n', 10002).length > 10000)
      )
        throw Error('差异超过 2 百万字符或 10000 行，请在本地编辑器查看')
      return result
    })
  })
}
function create() {
  const { width, height } = store.value
  win = new BrowserWindow({
    width,
    height,
    minWidth: 760,
    minHeight: 510,
    frame: false,
    icon: join(__dirname, '../../build/icon.png'),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })
  win.on('maximize', () => win.webContents.send('maximized', true))
  win.on('unmaximize', () => win.webContents.send('maximized', false))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('before-input-event', (e, k) => {
    // Reload keys never reach the page; forward them as the app's own refresh shortcut.
    if (
      k.type === 'keyDown' &&
      !k.alt &&
      !k.shift &&
      (k.key === 'F5' || ((k.control || k.meta) && k.key.toLowerCase() === 'r'))
    )
      win.webContents.send('shortcut', 'refresh')
    if (
      ((k.control || k.meta) && ['r', 's', 'p', '+', '-', '=', '0'].includes(k.key.toLowerCase())) ||
      k.key === 'F5'
    )
      e.preventDefault()
    if (!app.isPackaged && k.key === 'F12' && k.type === 'keyDown') win.webContents.toggleDevTools()
  })
  win.webContents.on('context-menu', (_, params) => {
    if (params.isEditable || params.selectionText)
      Menu.buildFromTemplate(
        params.isEditable
          ? [
              { role: 'undo' },
              { role: 'redo' },
              { role: 'cut' },
              { role: 'copy' },
              { role: 'paste' },
              { role: 'selectAll' },
            ]
          : [{ role: 'copy' }],
      ).popup({ window: win })
  })
  win.once('ready-to-show', () => win.show())
  let closing = false
  win.on('close', (e) => {
    if (closing) return
    e.preventDefault()
    if (tasks.writing) {
      dialog.showErrorBox('仍有 Git 操作', '请先等待操作完成或取消任务。')
      return
    }
    const { width, height } = win.getNormalBounds()
    tasks.cancel()
    store
      .update((v) => Object.assign(v, { width, height }))
      .then(() => {
        closing = true
        win.close()
      })
      .catch((err) => {
        if (
          dialog.showMessageBoxSync(win, {
            message: '保存失败：' + String(err),
            buttons: ['返回重试', '不保存并退出'],
          }) === 1
        ) {
          closing = true
          win.close()
        }
      })
  })
  void win.loadURL(page)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      win.restore()
      win.focus()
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
      store = new Store(join(app.getPath('userData'), 'nova.json'))
      await store.load()
      register()
      create()
      app.on('activate', () => {
        if (!BrowserWindow.getAllWindows().length) create()
      })
    })
    .catch((e) => {
      dialog.showErrorBox('启动失败', String(e))
      app.quit()
    })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
