import { randomUUID } from 'node:crypto'
import { mkdir, readdir, realpath, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, shell } from 'electron'
import { type Action, action, type ScanResult, type State } from '../../shared/ipc'
import { cloneName } from '../../shared/names'
import { closeSpace, hiddenBehind, reopenSpaces } from '../../shared/workspaces'
import { activeRepo, closeTab, forgetRepo, moveTab, openTabs, visitRepo } from '../../shared/repos'
import { logger, repository, store, tasks, win } from '../context'
import { redact } from '../git'
import { mt, setMainLang } from '../lang'
import { mcpState, resetMcpToken, syncMcp } from '../mcp'
import { ask, choose, confirm, reveal, revealItem, samePath } from '../platform'
import { checkEditor, findEditor, openEditor, openTerminal } from '../platform/launch'
import {
  detect,
  existingFile,
  missingRepos,
  readStatus,
  service,
  setVersion,
  version,
  warning,
} from '../repositories'
import { scanRepos } from '../scan'
import { showBadge, syncShell } from '../shell'
import { applyTheme, materialsSupported } from '../window'
import { handle } from './channel'

/** Folders the last scan found; `addMany` adds only these, never a path the window made up. */
let scanned = new Set<string>()
async function manage(a: Action): Promise<State> {
  if (a.op === 'load') await detect(store.value.git)
  if (a.op === 'prefs') {
    await store.update((v) => Object.assign(v.prefs, a.prefs))
    setMainLang(store.value.prefs)
    applyTheme()
    showBadge()
  }
  if (a.op === 'resetMcpToken') await resetMcpToken()
  if (a.op === 'load' || a.op === 'prefs') await syncMcp()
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
      setVersion(next)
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
  if (a.op === 'closeTab' || a.op === 'moveTab') {
    repository(a.id)
    await store.update((v) => (a.op === 'closeTab' ? closeTab(v, a.id) : moveTab(v, a.id, a.to)))
  }
  if (a.op === 'closeSpace') await store.update((v) => closeSpace(v, a.group))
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
    if (chosen && a.op === 'init') {
      if ((await readdir(chosen)).includes('.git')) throw Error('该目录已包含 .git，请直接添加')
      await confirm(win, '在此目录初始化 Git 仓库？', chosen)
    }
    if (chosen)
      await tasks.run(
        '',
        true,
        async (signal) => {
          let path: string = chosen
          /** The subfolder made for this clone. */
          let made = ''
          const git = service('', signal)
          if (a.op === 'clone') {
            if ((await readdir(path)).length) {
              // A non-empty folder gets a new subfolder named after the repository.
              const name = cloneName(a.url)
              const child = join(path, name)
              await mkdir(child)
              made = path = await realpath(child)
            }
            try {
              await git.clone(a.url, path)
            } catch (e) {
              // Left behind, the folder would be in the way of the next try. It was made just now, so nothing else is in it.
              if (made) await rm(made, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined)
              throw e
            }
          }
          if (a.op === 'init') await git.init(path)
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
      reopenSpaces(v, [a.group])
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
            reopenSpaces(v, [group ?? ''])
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
  const hidden = hiddenBehind(store.value)
  if (hidden !== undefined) await store.update((v) => reopenSpaces(v, [hidden]))
  syncShell()
  return {
    ...(scan && { scan }),
    ...(added && { added }),
    ...store.value,
    active: activeRepo(store.value)?.id ?? '',
    tabs: openTabs(store.value).map((r) => r.id),
    missing: await missingRepos(),
    mcp: mcpState(),
    version,
    materials: materialsSupported(),
    appVersion: app.getVersion(),
    warning: [warning, store.warning].filter(Boolean).join('\n'),
  }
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
export function registerManage() {
  handle('manage', async (raw) => {
    const a = action.safeParse(raw)
    if (!a.success) throw Error('无效设置请求')
    return manage(a.data)
  })
}
