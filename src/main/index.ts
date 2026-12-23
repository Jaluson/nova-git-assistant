import { release } from 'node:os'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import { basename, isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, readdir, stat } from 'node:fs/promises'
import { z } from 'zod'
import { action, askReply, command, type Action, type ScanResult, type State, type Status } from '../shared/ipc'
import { cloneName } from '../shared/names'
import { sideName } from '../shared/sides'
import { checkEditor, findEditor, openEditor, openTerminal } from './platform/launch'
import { activeRepo, byRecent, forgetRepo, visitRepo } from '../shared/repos'
import { Git, invalidateRefs, redact } from './git'
import { fileIn } from './git/files'
import { limits as undoLimits } from './git/undo'
import { Store } from './store'
import { Tasks, verifySource } from './guard'
import { createLogger } from './logging'
import { RepoWatcher } from './watch'
import {
  ask,
  choose,
  confirm,
  pageGone,
  reply,
  reveal,
  revealItem,
  samePath,
  within,
} from './platform'
import { scanRepos } from './scan'
import { mt, setMainLang } from './lang'

const tasks = new Tasks()
/**
 * Pushes the user approved together in one dialog, by repository id. Each covers one push of
 * the branch, tip and upstream that the dialog showed, for two minutes.
 */
const pushApprovals = new Map<string, { remote: string; head?: string; branch: string; upstream: string; until: number }>()
const pushList = z.array(z.object({ id: z.string().min(1).max(4096), remote: z.string().min(1).max(4096) })).min(1).max(500)
/** Folders the last scan found; `addMany` adds only these, never a path the window made up. */
let scanned = new Set<string>()
/** Git commands that only read; everything else takes the repository's write lock. */
/** Writes that rewrite files in the working tree, which a development build may be running from. */
const rewrites = new Set(['switch', 'track', 'merge', 'pull', 'cherryPick', 'revert', 'stashApply', 'stashPop', 'stashPush', 'undoCommit', 'checkout', 'rebase', 'resetTo', 'rewrite', 'splitCommit', 'undo'])
/** Repositories whose development-build warning was confirmed this session. */
const devWarned = new Set<string>()
const reads = new Set([
  'status',
  'refs',
  'summary',
  'lineStats',
  'diff',
  'history',
  'detail',
  'tagInfo',
  'remoteTags',
  'blob',
  'commitInfo',
  'compare',
  'compareDiff',
  'mergeCandidates',
  'contains',
  'fileHistory',
  'lineHistory',
  'blame',
  'compareRange',
  'rangeFileDiff',
  'rangeDiff',
  'predict',
  'rewritePreview',
  'undoLog',
  'conflict',
  'trashLog',
  'trashDiff',
  'lostCommits',
  'insights',
  'authors',
])
/** Commands that talk to a remote and wait their turn in the network queue. */
const networkOps = new Set(['fetch', 'pull', 'push', 'pushTo', 'pushTag', 'pushBranch', 'deleteRemoteBranch', 'tagDeleteRemote', 'remoteTags'])
let win: BrowserWindow,
  store: Store,
  version = '',
  warning = ''
let logger: ReturnType<typeof createLogger>
const watcher = new RepoWatcher(
  (id, refs) => {
    if (refs) invalidateRefs()
    if (win && !win.isDestroyed()) win.webContents.send('changed', id)
  },
  400,
  (id) => {
    clearTimeout(ignoreTimer)
    ignoreTimer = setTimeout(() => void listIgnored(id), 1000)
  },
)
let ignoreTimer: NodeJS.Timeout | undefined
let ignoredFor = ''
/**
 * Folders Git ignores as a whole (build output, caches), so saving files there never re-reads the
 * status. Listed once per open repository and again when a .gitignore changes; at most 5 seconds.
 */
async function listIgnored(id: string) {
  const repo = store.value.repos.find((r) => r.id === id)
  if (!repo) return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const out = await service(id, controller.signal).ignoredFolders(repo.path)
    watcher.ignore(id, out)
  } catch {
    watcher.ignore(id, [])
  } finally {
    clearTimeout(timer)
  }
}
/** Repository id a jump list entry or second launch asked for. */
const visitArg = (argv: string[]) => argv.find((a) => a.startsWith('--visit='))?.slice(8)
const page = new URL(
  (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
    pathToFileURL(join(__dirname, '../renderer/index.html')).href,
).href
/**
 * Forwards Git progress to the window. Percentage lines arrive by the hundred, so they are
 * coalesced to one per 100 ms; other lines go out at once, after any pending percentage line.
 */
function service(id: string, signal: AbortSignal, binary = store.value.git) {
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
function repository(id: string) {
  const repo = store.value.repos.find((r) => r.id === id)
  if (!repo) throw Error('仓库未注册')
  return repo
}
/** Lock keys by repository path: the common Git directory, which all worktrees of a repository share. */
const commonDirs = new Map<string, string>()
async function lockKey(id: string, path: string) {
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
/** Registered repositories whose folder is gone or is not a repository root any more. */
async function missingRepos() {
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
async function manage(a: Action): Promise<State> {
  if (a.op === 'load') await detect(store.value.git)
  if (a.op === 'prefs') {
    await store.update((v) => Object.assign(v.prefs, a.prefs))
    setMainLang(store.value.prefs)
    applyBackdrop()
  }
  if (a.op === 'openLogs') {
    await mkdir(logger.directory, { recursive: true })
    await reveal(logger.directory)
  }
  if (a.op === 'trash') {
    // Recoverable: the file goes to the recycle bin. Only untracked files qualify.
    const root = repository(a.id).path
    const file = await existingFile(root, a.path)
    await tasks.run(a.id, true, async (signal) => {
      const state = await readStatus(service(a.id, signal), root)
      if (!state.changes.some((c) => c.path === a.path && c.x === '?'))
        throw Error('只有未跟踪的文件可以移到回收站')
      await confirm(win, '把此文件移到回收站？可从回收站恢复。', join(root, a.path))
      await shell.trashItem(file)
    })
  }
  if (a.op === 'chooseGit' || a.op === 'resetGit') {
    const path = a.op === 'chooseGit' ? await choose(win, mt('选择受信任的 Git 程序'), 'git') : ''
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
    revealItem(await existingFile(repository(a.id).path, a.path))
  }
  if (a.op === 'chooseEditor') await pickEditor()
  if (a.op === 'resetEditor')
    await store.update((v) => {
      delete v.editor
    })
  if (a.op === 'openEditor') {
    const root = await realpath(repository(a.id).path)
    const target = a.path === undefined ? root : await existingFile(root, a.path)
    const editor = store.value.editor ?? (await pickEditor(true))
    if (editor) await openEditor(editor, target, root)
  }
  if (a.op === 'openTerminal') {
    const root = await realpath(repository(a.id).path)
    if (!(await stat(root)).isDirectory()) throw Error('目录不可用')
    await openTerminal(root)
  }
  if (a.op === 'visit' || a.op === 'star' || a.op === 'forget') {
    repository(a.id)
    const now = Date.now()
    await store.update((v) => {
      const i = v.repos.findIndex((r) => r.id === a.id)
      if (i < 0) throw Error('仓库已移除')
      if (a.op === 'star') v.repos[i].star = !v.repos[i].star
      else if (a.op === 'visit') visitRepo(v, a.id, now)
      else forgetRepo(v, a.id)
    })
  }
  if (a.op === 'trust') {
    const { path } = repository(a.id)
    if (!(await stat(path)).isDirectory()) throw Error('目录不可用')
    await confirm(
      win,
      '信任此目录？',
      `${path}\n\n这会在 Git 的全局配置中加入 safe.directory。只在确认仓库来源可信时这样做：Git 会执行仓库里的钩子和过滤器。`,
    )
    await tasks.run(a.id, true, (signal) => service(a.id, signal).trust(path), { op: 'trust' })
  }
  if (a.op === 'add' || a.op === 'addPath' || a.op === 'init' || a.op === 'clone' || a.op === 'locate') {
    const chosen =
      a.op === 'addPath'
        ? await realpath(a.path).catch(() => {
            throw Error('目录不可用')
          })
        : await choose(
            win,
            {
              add: mt('选择可信的本地 Git 仓库'),
              init: mt('选择要初始化的目录'),
              clone: mt('选择克隆目标目录（非空时会在其中新建子目录）'),
              locate: mt('重新选择仓库目录'),
            }[a.op],
          )
    if (chosen && a.op === 'addPath') {
      if (!(await stat(chosen)).isDirectory()) throw Error('请拖入仓库根目录，而不是文件')
      // The path came from a drop, not from the native chooser, so the user confirms it.
      await confirm(win, '把此目录添加为仓库？Git 可能执行其中的钩子和过滤器，请只添加可信的仓库。', chosen)
    }
    if (chosen)
      await tasks.run(
        '',
        true,
        async (signal) => {
          let path: string = chosen
          const git = service('', signal)
          if (a.op === 'clone') {
            if ((await readdir(path)).length) {
              // A non-empty folder gets a new subfolder named after the repository.
              const name = cloneName(a.url)
              const child = join(path, name)
              await mkdir(child)
              path = await realpath(child)
            }
            await git.clone(a.url, path)
          }
          if (a.op === 'init') {
            if ((await readdir(path)).includes('.git')) throw Error('该目录已包含 .git，请直接添加')
            await confirm(win, '在此目录初始化 Git 仓库？', path)
            await git.init(path)
          }
          const root = await realpath(await git.root(path))
          if (!samePath(root, path)) throw Error(`请选择仓库根目录：${root}`)
          const now = Date.now()
          await store.update((v) => {
            const existing = v.repos.find((r) => samePath(r.path, root))
            const prior = a.op === 'locate' ? repository(a.id) : existing
            if (existing && existing.id !== prior?.id) throw Error('此仓库已存在')
            const id = prior?.id ?? randomUUID()
            const entry = { id, name: basename(root) || root, path: root, star: prior?.star ?? false }
            // A relocated repository keeps its place in the list; a new one goes on top.
            const at = v.repos.findIndex((r) => r.id === id)
            if (at >= 0) v.repos[at] = { ...v.repos[at], ...entry }
            else v.repos.unshift(entry)
            visitRepo(v, id, now)
          })
        },
        { op: a.op, network: a.op === 'clone' },
      )
  }
  let scan: ScanResult | undefined
  let added: State['added']
  if (a.op === 'group') {
    await store.update((v) => {
      for (const r of v.repos)
        if (a.ids.includes(r.id)) {
          if (a.group) r.group = a.group
          else delete r.group
        }
    })
  }
  if (a.op === 'scan') {
    const root = await choose(win, mt('选择要扫描的父目录（例如存放所有项目的文件夹）'))
    if (root)
      await tasks.run(
        '',
        true,
        async (signal) => {
          const { found, partial } = await scanRepos(root, { signal })
          scanned = new Set(found.map((f) => f.path))
          scan = {
            root,
            partial,
            found: found.map((f) => ({ ...f, known: store.value.repos.some((r) => samePath(r.path, f.path)) })),
          }
        },
        { op: 'scan' },
      )
  }
  if (a.op === 'addMany') {
    const paths = a.paths.filter((p) => scanned.has(p))
    if (paths.length !== a.paths.length) throw Error('只能添加扫描找到的目录，请重新扫描')
    const group = a.group || undefined
    added = []
    await tasks.run(
      '',
      true,
      async (signal) => {
        const git = service('', signal)
        const roots: string[] = []
        for (const path of paths) {
          signal.throwIfAborted()
          try {
            const real = await realpath(path)
            const root = await realpath(await git.root(real))
            if (!samePath(root, real)) throw Error(`不是仓库根目录（根目录是 ${root}）`)
            if (store.value.repos.some((r) => samePath(r.path, root)) || roots.some((r) => samePath(r, root)))
              throw Error('已在列表中')
            roots.push(root)
            added!.push({ path })
          } catch (e) {
            added!.push({ path, error: redact(e instanceof Error ? e.message : String(e)) })
          }
        }
        if (roots.length)
          await store.update((v) => {
            // Appended in folder order, after the repositories already listed.
            for (const root of roots)
              v.repos.push({ id: randomUUID(), name: basename(root) || root, path: root, star: false, ...(group && { group }) })
          })
      },
      { op: 'addMany' },
    )
  }
  if (a.op === 'revealWorktree') {
    // Only a folder that the registered repository itself lists as a worktree; never an arbitrary path.
    const source = repository(a.id)
    const found = await tasks.run(a.id, false, async (signal) => {
      const s = await readStatus(service(a.id, signal), source.path)
      return s.worktrees.find((w) => samePath(w.path, a.path) && !w.prunable && !w.bare)?.path
    })
    if (!found || !(await stat(found).catch(() => undefined))?.isDirectory()) throw Error('找不到该工作树，请刷新')
    await reveal(found)
  }
  if (a.op === 'openWorktree') {
    // Only a worktree that the registered repository itself lists can be opened this way.
    const source = repository(a.id)
    await tasks.run(a.id, false, async (signal) => {
      const git = service(a.id, signal)
      const s = await readStatus(git, source.path)
      const target = s.worktrees.find((w) => samePath(w.path, a.path))
      if (!target || target.bare || target.prunable) throw Error('找不到该工作树，请刷新')
      const root = await realpath(target.path)
      if (!samePath(await realpath(await git.root(root)), root)) throw Error('工作树目录不可用')
      const main = s.worktrees.find((w) => w.main)?.path
      await store.update((v) => {
        let entry = v.repos.find((r) => samePath(r.path, root))
        if (!entry) {
          entry = {
            id: randomUUID(),
            name: basename(root) || root,
            path: root,
            star: false,
            ...(source.group && { group: source.group }),
            ...(!target.main && main && { worktreeOf: main }),
          }
          // Listed right after the repository it was opened from.
          const at = v.repos.findIndex((r) => r.id === source.id)
          v.repos.splice(at + 1, 0, entry)
        }
        visitRepo(v, entry.id, Date.now())
      })
    })
  }
  syncShell()
  return {
    ...(scan && { scan }),
    ...(added && { added }),
    ...store.value,
    active: activeRepo(store.value)?.id ?? '',
    missing: await missingRepos(),
    version,
    appVersion: app.getVersion(),
    micaSupported: micaSupported(),
    warning: [warning, store.warning].filter(Boolean).join('\n'),
  }
}
/** Reads the status, which is the one thing this command answers with. */
const readStatus = async (git: Git, path: string, cached = false) => (await git.execute(path, { op: 'status', cached })) as Status
/** The real path of an existing file of a working tree; anything outside it or a folder is refused. */
async function existingFile(root: string, path: string) {
  const file = await realpath(await fileIn(root, path)).catch((e: NodeJS.ErrnoException) => {
    throw e.code ? Error('文件在工作区中不存在') : e
  })
  // The file itself may be a link that leads out.
  if (!within(await realpath(root), file) || (await lstat(file)).isDirectory()) throw Error('无效的文件路径')
  return file
}
/**
 * Lets the user choose the program files are opened with and remembers it. With `suggest`, an installed VS Code is
 * offered first. Undefined when the user backs out.
 */
async function pickEditor(suggest = false): Promise<string | undefined> {
  const found = suggest ? await findEditor() : undefined
  let path = found
  if (!found || !(await ask(win, { message: '用 VS Code 作为外部编辑器？', detail: found, ok: '使用', cancel: '选择其他程序…' }))) {
    path = await choose(win, mt('选择用来打开文件的编辑器'), 'program')
    if (!path) return undefined
    await checkEditor(path)
    await confirm(win, '允许用这个程序打开仓库里的文件？', path)
  }
  await store.update((v) => {
    v.editor = path
  })
  return path
}
/** Things that follow the repository list: the file watcher and the taskbar jump list. */
function syncShell() {
  const open = activeRepo(store.value)
  if (open && win && !win.isDestroyed()) {
    watcher.start(open.id, open.path)
    if (ignoredFor !== open.id + '\0' + open.path) {
      ignoredFor = open.id + '\0' + open.path
      void listIgnored(open.id)
    }
    // A linked worktree keeps HEAD, its index and the shared refs outside its folder; watch those too.
    void service(open.id, new AbortController().signal)
      .gitDirs(open.path)
      .then(({ own, common }) => {
        const inside = relative(open.path, own)
        if (!inside.startsWith('..') && !isAbsolute(inside)) return
        const name = relative(common, own).replace(/\\/g, '/')
        if (activeRepo(store.value)?.id === open.id && name.startsWith('worktrees/'))
          watcher.start(open.id, open.path, { dir: common, own: name })
      })
      .catch(() => {})
  } else watcher.stop()
  if (app.isPackaged && process.platform === 'win32')
    try {
      app.setJumpList([
        {
          type: 'tasks',
          items: byRecent(store.value.repos).slice(0, 8).map((r) => ({
            type: 'task' as const,
            title: r.name,
            description: r.path,
            program: process.execPath,
            args: `--visit=${r.id}`,
            iconPath: process.execPath,
            iconIndex: 0,
          })),
        },
      ])
    } catch {
      // The jump list is a convenience.
    }
}
/** Mica backdrop and the matching opaque background color before first paint. */
/**
 * Mica is drawn only on Windows 11 (build 22000 and later). Elsewhere the window keeps its opaque
 * colour, so a transparent background never shows through on an older system.
 */
function micaSupported() {
  return process.platform === 'win32' && Number(release().split('.')[2]) >= 22000
}
function micaOn(mica: boolean) {
  return mica && micaSupported()
}
function applyBackdrop() {
  if (!win || win.isDestroyed()) return
  const { theme, mica: wanted } = store.value.prefs
  const mica = micaOn(wanted)
  if (process.platform === 'win32') {
    try {
      win.setBackgroundMaterial(mica ? 'mica' : 'none')
    } catch {
      // Older Windows builds have no backdrop material.
    }
  }
  win.setBackgroundColor(mica ? '#00000000' : desk(theme))
}
function desk(theme: 'system' | 'light' | 'dark') {
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)
  return dark ? '#252525' : '#f3f3f3'
}
/** Throws unless the message comes from the main frame of this window's page. Every channel goes through it. */
function fromPage(e: Pick<IpcMainEvent, 'sender' | 'senderFrame'>) {
  verifySource(e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame, e.senderFrame?.url ?? '', page)
}
function handle(channel: string, fn: (...args: unknown[]) => Promise<unknown>) {
  ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      fromPage(e)
      return await fn(...args)
    } catch (e) {
      throw Error(redact(e instanceof Error ? e.message : String(e)).slice(0, 6000), { cause: e })
    }
  })
}
/** One-way messages from the page: a message from anywhere else is dropped; the caller parses the rest. */
function listen(channel: string, fn: (raw: unknown) => void) {
  ipcMain.on(channel, (e, raw: unknown) => {
    try {
      fromPage(e)
    } catch {
      return
    }
    fn(raw)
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
  handle('badge', async (count) => {
    if (typeof count !== 'number' || process.platform !== 'win32') return
    win.setOverlayIcon(count > 0 ? badgeIcon() : null, count > 0 ? mt('{count} 个未提交的改动', { count }) : '')
  })
  listen('log-error', (message) => {
    if (typeof message === 'string') void logger.write('renderer', message)
  })
  handle('ask-reply', async (raw) => {
    const r = askReply.safeParse(raw)
    if (!r.success) throw Error('无效询问回复')
    return reply(win, r.data.id, r.data.ok)
  })
  handle('cancel', async (id) => {
    if (typeof id !== 'string') throw Error('无效任务')
    if (id) repository(id)
    tasks.cancel(id)
  })
  handle('cancelTask', async (task) => {
    if (typeof task !== 'number' || !Number.isInteger(task)) throw Error('无效任务')
    tasks.cancelTask(task)
  })
  handle('tasks', async () => tasks.list())
  handle('approvePush', async (raw) => {
    const parsed = pushList.safeParse(raw)
    if (!parsed.success) throw Error('无效推送请求')
    const plans = await Promise.all(
      parsed.data.map(async ({ id, remote }) => {
        const { path, name } = repository(id)
        const s = await tasks.run(id, false, (signal) => readStatus(service(id, signal), path))
        if (s.detached || !s.upstream || !s.ahead) return undefined
        return { id, remote, name, head: s.head, branch: s.branch, upstream: s.upstream, ahead: s.ahead }
      }),
    )
    const go = plans.filter((p) => !!p)
    if (!go.length) return []
    await confirm(
      win,
      `推送 ${go.length} 个仓库的当前分支？`,
      go.map((p) => `${p.name}：${p.branch} → ${p.upstream}（${p.ahead} 个提交）`).join('\n'),
    )
    const until = Date.now() + 120000
    for (const p of go)
      pushApprovals.set(p.id, { remote: p.remote, head: p.head, branch: p.branch, upstream: p.upstream, until })
    return go.map((p) => p.id)
  })
  handle('git', async (id, raw) => {
    const parsed = command.safeParse(raw)
    if (typeof id !== 'string' || !parsed.success) throw Error('无效 Git 请求')
    const c = parsed.data
    const { path } = repository(id)
    const write = !reads.has(c.op)
    const started = Date.now()
    const lock = write ? await lockKey(id, path) : id
    if (write && !win.isDestroyed()) win.setProgressBar(2, { mode: 'indeterminate' })
    return tasks
      .run(id, write, async (signal) => {
      const git = service(id, signal)
      await checkRoot(git, path)
      let run = c
      // `npm run dev` serves the window straight from its source folder; rewriting that folder
      // hot-reloads the running app with another version of itself, which can leave it blank.
      if (!app.isPackaged && rewrites.has(c.op) && !devWarned.has(id) && within(path, app.getAppPath())) {
        await confirm(
          win,
          '这个仓库是正在以开发模式运行的 Nova 自身的源码',
          [
            path,
            '切换分支、合并、拉取或恢复储藏会改动正在运行的界面代码，开发服务器会立即热更新，界面可能白屏。',
            '操作完成后需要重新运行 npm run dev。想安心管理这个仓库，可以用打包好的版本（npm run dist:win）或另一份克隆。',
            '本次运行中不再提醒这个仓库。',
          ].join('\n'),
        )
        devWarned.add(id)
      }
      if (c.op === 'speedup' && c.enable)
        await confirm(
          win,
          '为这个仓库开启 Git 加速？',
          [
            path,
            '会在这个仓库的 .git/config 中设置：',
            'core.untrackedCache = true：缓存未跟踪文件的扫描结果',
            'core.fsmonitor = true：使用 Git 自带的文件监视进程（Windows 和 macOS，Git 2.37 及以上）',
            '并写入提交图文件（commit-graph），加快历史、文件历史和路径筛选。',
            '只影响这个仓库，命令行里的 Git 也会用上。可以随时在仓库菜单里关闭。',
          ].join('\n'),
        )
      if (c.op === 'worktreeRemove') {
        // The main process looks at the worktree itself and asks; uncommitted work decides --force.
        const s = await readStatus(git, path)
        const target = s.worktrees.find((w) => samePath(w.path, c.path))
        if (!target || target.main || target.current) throw Error('只能删除其他的工作树，请刷新后重试')
        const dirty = target.prunable ? 0 : await git.dirty(target.path)
        await confirm(
          win,
          dirty ? '删除工作树和其中未提交的改动？' : '删除工作树？',
          [
            target.path,
            `分支：${target.branch || '（分离 HEAD）'}`,
            dirty
              ? `有 ${dirty} 个文件的改动或未跟踪文件还没提交，删除后无法恢复。`
              : '工作树是干净的。删除的是这个目录，分支和提交都会保留。',
          ].join('\n'),
          dirty > 0,
        )
        run = { ...c, force: dirty > 0 }
      }
      /**
       * Asks before something that replaces files of the working tree, and says whether they can be brought back.
       * Returns whether the user accepted losing the ones too big to keep a copy of.
       */
      const losing = async (message: string, files: string[], detail: string[]) => {
        const big = await git.oversized(path, files)
        await confirm(
          win,
          message,
          [
            path,
            ...detail,
            big.length ? '以下文件过大，不留副本，丢弃后无法恢复：' : '现在的内容会留一份副本，可以在“找回”中恢复。',
            ...big,
          ].join('\n'),
          true,
        )
        return big.length > 0
      }
      if (c.op === 'discard')
        run = { ...c, lossy: await losing('丢弃以下文件的未暂存修改？', c.files, c.files) }
      if (c.op === 'patch' && c.mode === 'discard')
        run = { ...c, lossy: await losing('丢弃选中的未暂存修改？', [c.path], [`${c.path}（第 ${c.hunk + 1} 块）`]) }
      if (c.op === 'resolveOurs' || c.op === 'resolveTheirs') {
        const s = await readStatus(git, path, true)
        const { text, vars } = sideName(s.sides, c.op === 'resolveOurs' ? 'ours' : 'theirs')
        run = { ...c, lossy: await losing('这些冲突文件整个采用一方的版本？', c.files, [mt('采用：{name}', { name: mt(text, vars) }), ...c.files]) }
      }
      if (c.op === 'abort') {
        const s = await readStatus(git, path, true)
        const changed = s.changes.filter((f) => f.x !== '?').map((f) => f.path)
        run = { ...c, lossy: await losing('中止正在进行的合并、变基、拣选或还原？', changed, []) }
      }
      if (c.op === 'trashClear')
        await confirm(win, '清空这个仓库里丢弃的更改？', `${path}\n清空后无法恢复。`, true)
      if (c.op === 'delete' || c.op === 'removeRemote' || c.op === 'tagDelete')
        await confirm(
          win,
          { delete: '删除本地分支？', removeRemote: '移除远程配置和跟踪引用？', tagDelete: '删除本地标签？' }[
            c.op
          ],
          path + '\n' + c.name,
          true,
        )
      if (c.op === 'deleteBranches')
        await confirm(win, `删除 ${c.names.length} 个本地分支？`, [path, ...c.names].join('\n'), true)
      if (c.op === 'stashDrop')
        await confirm(win, '删除这条储藏？无法撤销。', `${path}\nstash@{${c.index}}`, true)
      if (c.op === 'undoCommit')
        await confirm(
          win,
          '撤销最近一次提交？',
          `${path}\n${c.hash.slice(0, 8)}\n提交内的更改会保留在暂存区。`,
        )
      if (c.op === 'rebase') {
        const on = await readStatus(git, path)
        await confirm(
          win,
          '变基当前分支？',
          [
            path,
            `${on?.branch ?? ''} → ${c.onto}`,
            '当前分支上的提交会在目标之后重新应用，提交哈希会改变。已推送到远程的提交不能变基。遇到冲突时变基会停在中途，可在工作区继续或中止。',
          ].join('\n'),
        )
      }
      if (c.op === 'resetTo')
        await confirm(
          win,
          '把当前分支重置到这个提交？',
          [
            path,
            c.hash.slice(0, 8),
            c.mode === 'soft'
              ? '之后的提交会被撤掉，它们的更改保留在暂存区。'
              : '之后的提交会被撤掉，它们的更改保留在工作区，但不再暂存。',
            '只有没推送过的提交可以这样重置。',
          ].join('\n'),
          true,
        )
      if (c.op === 'rewrite') {
        const counts = new Map<string, number>()
        for (const step of c.plan.steps) counts.set(step.action, (counts.get(step.action) ?? 0) + 1)
        const names: Record<string, string> = { pick: '保留', reword: '改说明', squash: '压缩', fixup: '并入', drop: '删除' }
        // The commits that change, by subject, so the dialog says which ones (a reorder alone moves only picks).
        const changed = c.plan.steps.filter((s) => s.action !== 'pick')
        const shownSteps = await Promise.all(
          changed.slice(0, 8).map(async (s) => {
            const info = await git.execute(path, { op: 'commitInfo', rev: s.hash }).catch(() => undefined)
            const subject = info && typeof info === 'object' && 'subject' in info ? String(info.subject) : ''
            return `  ${names[s.action]}  ${s.hash.slice(0, 8)} ${subject}`
          }),
        )
        if (changed.length > 8) shownSteps.push(`  …另有 ${changed.length - 8} 个`)
        await confirm(
          win,
          '整理当前分支的提交？',
          [
            path,
            `${c.plan.steps.length} 个提交：` + [...counts].map(([a, n]) => `${names[a]} ${n}`).join('，'),
            ...shownSteps,
            '提交哈希会改变。只有没推送过的提交可以整理；完成后可在操作记录中撤销。',
          ].join('\n'),
          c.plan.steps.some((s) => s.action === 'drop'),
        )
      }
      if (c.op === 'splitCommit')
        await confirm(
          win,
          '拆分这个提交？',
          [path, c.hash.slice(0, 8) + ` → ${c.groups.length} 个提交`, '文件内容不变，提交哈希会改变。完成后可在操作记录中撤销。'].join('\n'),
        )
      if (c.op === 'undo') {
        const log = await git.execute(path, { op: 'undoLog' })
        const entry = Array.isArray(log) ? (log as { id: string; op: string; refs: { name: string; before: string; after: string }[] }[]).find((e) => e.id === c.id) : undefined
        if (!entry) throw Error('这条操作记录已不存在，请刷新')
        await confirm(
          win,
          '撤销这次操作？',
          [
            path,
            ...entry.refs.map((r) => `${r.name.replace(/^refs\/heads\//, '')}：${r.after.slice(0, 8) || '（无）'} → ${r.before.slice(0, 8) || '（删除）'}`),
            '撤销本身也会记入操作记录，可以再撤销回来。',
          ].join('\n'),
        )
      }
      if (c.op === 'undoClear')
        await confirm(win, '清空这个仓库的操作记录？', `${path}\n清空后无法恢复，之前的操作也不能再撤销。`, true)
      if (c.op === 'pushTo')
        await confirm(win, '推送到这个提交为止？', `${path}\n${c.hash.slice(0, 8)} → ${c.remote}/${c.branch}\n只做快进推送，不会覆盖远程上的提交。`)
      if (c.op === 'pushTag')
        await confirm(win, '推送标签到远程？', `${path}\n${c.name} → ${c.remote}`)
      if (c.op === 'pushBranch')
        await confirm(
          win,
          c.force ? '强制推送分支？' : '推送分支？',
          [
            path,
            `${c.name} → ${c.remote}`,
            c.force
              ? '远程分支上本地没有的提交会被覆盖。若有人在你上次 Fetch 之后推送过，Git 会拒绝，不会丢失他们的提交。'
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          !!c.force,
        )
      if (c.op === 'deleteRemoteBranch')
        await confirm(
          win,
          '删除远程分支？',
          `${path}\n${c.name}\n其他人将无法再从远程获取这个分支。若它在你上次 Fetch 之后有新提交，Git 会拒绝删除。`,
          true,
        )
      if (c.op === 'tagDeleteRemote') {
        const found = await git.execute(path, { op: 'remoteTags', remote: c.remote, names: [c.name] })
        if (!Array.isArray(found) || !found.length) throw Error('远程没有这个标签')
        await confirm(
          win,
          '删除远程标签？',
          `${path}\n${c.name} @ ${c.remote}\n其他人将无法再从远程获取这个标签；已经拉取过的人本地仍保留它。若它在刚才查看之后被改动，Git 会拒绝删除。`,
          true,
        )
      }
      if (c.op === 'push') {
        const before = await readStatus(git, path)
        if (before.detached)
          throw Error('请先切换到本地分支')
        const target = before.upstream.startsWith(c.remote + '/')
          ? before.upstream
          : c.remote + '/' + before.branch
        // A push approved in a batch dialog goes ahead once, if nothing about it changed since.
        const approved = pushApprovals.get(id)
        pushApprovals.delete(id)
        if (
          !approved ||
          approved.until < Date.now() ||
          approved.remote !== c.remote ||
          approved.head !== before.head ||
          approved.branch !== before.branch ||
          approved.upstream !== before.upstream
        )
          await confirm(
            win,
            '推送当前分支？',
            [path, before.branch + ' → ' + target, before.upstream ? '' : '首次推送将设置上游。'].join('\n'),
          )
        const now = await readStatus(git, path)
        if (
          now.head !== before.head ||
          now.branch !== before.branch ||
          now.upstream !== before.upstream
        )
          throw Error('分支状态已变化，请重新确认')
      }
      undoLimits.keep = store.value.prefs.undoKeep
      undoLimits.days = store.value.prefs.undoDays
      if (write) {
        signal.throwIfAborted()
        if (repository(id).path !== path) throw Error('仓库已切换')
        await checkRoot(git, path)
      }
      const result = await git.execute(path, run)
      if (
        c.op === 'diff' &&
        typeof result === 'string' &&
        (result.length > 2000000 || result.split('\n', 10002).length > 10000)
      )
        throw Error('差异超过 2 百万字符或 10000 行，请在本地编辑器查看')
      return result
    }, write || networkOps.has(c.op) ? { op: c.op, network: networkOps.has(c.op) } : undefined, lock)
      .then(
        (result) => {
          if (write) {
            invalidateRefs()
            finished(id, c.op, started, undefined)
          }
          return result
        },
        (error) => {
          if (write) {
            invalidateRefs()
            finished(id, c.op, started, error)
          }
          throw error
        },
      )
  })
}
let badge: Electron.NativeImage | undefined
/** A 16×16 accent dot, drawn pixel by pixel so no image file has to ship. */
function badgeIcon() {
  if (badge) return badge
  const size = 16
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - 7.5, y - 7.5)
      const alpha = Math.max(0, Math.min(1, 7.5 - distance))
      const i = (y * size + x) * 4
      buffer.set([0xfc, 0x5d, 0x6d, Math.round(alpha * 255)], i) // BGRA of #6d5dfc
    }
  return (badge = nativeImage.createFromBitmap(buffer, { width: size, height: size }))
}
/** Clears the taskbar progress; a long task that ended in the background gets a flash and a notice. */
function finished(id: string, op: string, started: number, error: unknown) {
  if (win.isDestroyed()) return
  if (error) {
    win.setProgressBar(1, { mode: 'error' })
    setTimeout(() => !win.isDestroyed() && win.setProgressBar(-1), 1500)
  } else win.setProgressBar(-1)
  if (win.isFocused() || Date.now() - started < 3000 || !store.value.prefs.notify) return
  win.flashFrame(true)
  if (Notification.isSupported()) {
    const name = store.value.repos.find((r) => r.id === id)?.name ?? ''
    new Notification({
      title: 'Nova-Git 助手',
      body: `${name} · ${mt(error ? '{op} 失败' : '{op} 已完成', { op })}`,
      silent: true,
    }).show()
  }
}
/** Saved window position, if it still lies on a connected display. */
function placement() {
  const { x, y, width } = store.value
  if (x === undefined || y === undefined) return {}
  const visible = screen.getAllDisplays().some(({ workArea: a }) =>
    x + width > a.x + 80 && x < a.x + a.width - 80 && y >= a.y - 8 && y < a.y + a.height - 80,
  )
  return visible ? { x, y } : {}
}
function create() {
  const { width, height, maximized } = store.value
  win = new BrowserWindow({
    width,
    height,
    ...placement(),
    minWidth: 760,
    minHeight: 510,
    frame: false,
    // Without this a dark theme flashes white until the page paints.
    backgroundColor: micaOn(store.value.prefs.mica) ? '#00000000' : desk(store.value.prefs.theme),
    ...(micaOn(store.value.prefs.mica) && { backgroundMaterial: 'mica' as const }),
    // Windows taskbar icons render best from ICO; other platforms keep the PNG.
    icon: join(__dirname, process.platform === 'win32' ? '../../build/icon.ico' : '../../build/icon.png'),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })
  // A crashed renderer leaves a blank window; reload it, but stop after three crashes a minute.
  let crashes: number[] = []
  win.webContents.on('render-process-gone', (_e, details) => {
    void logger.write('main', `renderer gone: ${details.reason} (exit code ${details.exitCode})`)
    if (details.reason === 'clean-exit' || win.isDestroyed()) return
    const now = Date.now()
    crashes = [...crashes.filter((t) => now - t < 60000), now]
    if (crashes.length <= 3) win.webContents.reload()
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
  win.once('ready-to-show', () => {
    if (maximized) win.maximize()
    win.show()
  })
  win.on('focus', () => win.flashFrame(false))
  // A page that reloads, or a window that goes away, can no longer answer the questions it was asked.
  win.webContents.on('did-start-loading', () => pageGone(win))
  win.on('closed', () => pageGone(win))
  let closing = false
  // Closes for real, without asking again: the user has already chosen to quit.
  const forceClose = () => {
    closing = true
    win.close()
  }
  // One question about running writes at a time: a close asked again while it is open waits for it.
  let asking = false
  win.on('close', (e) => {
    if (closing) return
    e.preventDefault()
    if (tasks.writing) {
      if (asking) return
      asking = true
      void ask(win, {
        message: '仍有 Git 操作在进行',
        detail: '直接退出可能让操作停在中途。取消任务不会回滚已经发生的 Git 更改。',
        ok: '取消任务并退出',
        cancel: '继续等待',
        danger: true,
      }).then((quit) => {
        asking = false
        if (!quit) return
        tasks.cancel()
        // Give the cancelled processes a moment to end, then close for real. The user has already
        // chosen to quit, so the forced close must not ask the same question again.
        const deadline = Date.now() + 5000
        const retry = () => {
          if (win.isDestroyed()) return
          if (tasks.writing && Date.now() <= deadline) {
            setTimeout(retry, 100)
            return
          }
          forceClose()
        }
        setTimeout(retry, 100)
      })
      return
    }
    // Let the page write preferences it still holds back (they are saved a moment after a change).
    const settled = new Promise<void>((resolve) => {
      const ready = () => {
        clearTimeout(timer)
        ipcMain.removeListener('close-ready', ready)
        resolve()
      }
      const timer = setTimeout(ready, 1500)
      ipcMain.on('close-ready', ready)
      win.webContents.send('before-close')
    })
    const { x, y, width, height } = win.getNormalBounds()
    const isMaximized = win.isMaximized()
    watcher.stop()
    tasks.cancel()
    settled
      .then(() =>
        store.update((v) => Object.assign(v, { x, y, width, height, maximized: isMaximized })),
      )
      .then(forceClose)
      .catch((err) => {
        void ask(win, {
          message: '保存失败：' + String(err),
          ok: '不保存并退出',
          cancel: '返回重试',
          danger: true,
        }).then((quit) => {
          if (quit) forceClose()
        })
      })
  })
  void win.loadURL(page)
}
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
      store = new Store(join(app.getPath('userData'), 'nova.json'))
      logger = createLogger(app.getPath('logs'))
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
      register()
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
