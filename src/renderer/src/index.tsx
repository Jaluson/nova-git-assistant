import { createRoot } from 'react-dom/client'
import { useState, useRef, useEffect, useCallback } from 'react'
import {
  PanelLeft,
  GitBranch,
  ArrowDownToLine,
  ArrowUpFromLine,
  CloudDownload,
  RefreshCw,
  Settings,
  Terminal,
  Plus,
  ChevronDown,
  AlertCircle,
  Keyboard,
  X,
  CircleAlert,
  CircleCheck,
  Files,
  History,
  Archive,
  GitBranchPlus,
  Globe,
  FolderOpen,
  FolderPlus,
} from 'lucide-react'
import type { Action, Command, Prefs, Repo, State, Status } from '../../shared/ipc'
import {
  Menu,
  Dialog,
  Prompt,
  Toast,
  Segmented,
  Select,
  menuAt,
  Ui,
  type Options,
  type Form,
  type Notice,
  type Popup,
} from './components'
import Sidebar, { branchPrompt, remotePrompt, urlHint } from './Sidebar'
import Workspace, { stashPrompt, type View } from './Workspace'
import { Logo, Welcome } from './Welcome'
import RepoSwitcher, { type SwitcherAction, type SwitcherAnchor } from './RepoSwitcher'
import { keyLabel, shortcuts, useShortcuts } from './shortcuts'
import { relativeTime } from './format'
import './styles/tokens.css'
const api = window.nova
const fontSizes = [12, 13, 14, 15, 16, 17, 18].map((n) => ({
  value: n,
  label: n + 'px',
  tag: n === 13 ? '默认' : undefined,
}))
const accents: [Prefs['accent'], string, string][] = [
  ['violet', '紫', '#6d5dfc'],
  ['blue', '蓝', '#2563eb'],
  ['green', '绿', '#16825d'],
  ['orange', '橙', '#c2410c'],
]
/** Asks the open diff or file list to move; see WorkspaceDiff and History. */
const nav = (kind: 'file' | 'hunk', step: number) =>
  dispatchEvent(new CustomEvent('nova:nav', { detail: { kind, step } }))
function errorText(e: unknown) {
  return String(e)
    .replace(/^.*?Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '')
}
const opNames: Partial<Record<Command['op'], string>> = {
  stage: '暂存',
  unstage: '取消暂存',
  discard: '丢弃',
  commit: '提交',
  undoCommit: '撤销提交',
  create: '新建分支',
  switch: '切换分支',
  delete: '删除分支',
  merge: '合并',
  track: '跟踪分支',
  rename: '重命名',
  addRemote: '添加远程',
  editRemote: '修改远程',
  removeRemote: '移除远程',
  fetch: 'Fetch',
  pull: 'Pull',
  push: 'Push',
  stashPush: '储藏',
  stashApply: '应用储藏',
  stashPop: '弹出储藏',
  stashDrop: '删除储藏',
  tagCreate: '创建标签',
  tagDelete: '删除标签',
  pushTag: '推送标签',
}
function WindowControls({ onError }: { onError: (message: string) => void }) {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    let pending = true
    const unsubscribe = api.onMaximized((value) => {
      pending = false
      setMaximized(value)
    })
    api
      .isMaximized()
      .then((value) => {
        if (pending) setMaximized(value)
      })
      .catch((e) => onError(errorText(e)))
    return () => {
      pending = false
      unsubscribe()
    }
  }, [onError])
  const control = (op: Parameters<typeof api.windowControl>[0]) =>
    api.windowControl(op).catch((e) => onError(errorText(e)))
  return (
    <div className="window-controls" role="group" aria-label="窗口控制">
      <button title="最小化" aria-label="最小化" onClick={() => control('minimize')}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 8.5h10" />
        </svg>
      </button>
      <button
        title={maximized ? '还原窗口' : '最大化'}
        aria-label={maximized ? '还原窗口' : '最大化'}
        onClick={() => control('toggleMaximize')}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d={maximized ? 'M5.5 5.5v-3h8v8h-3 M2.5 5.5h8v8h-8z' : 'M3.5 3.5h9v9h-9z'} />
        </svg>
      </button>
      <button
        className="window-close"
        title="关闭窗口"
        aria-label="关闭窗口"
        onClick={() => control('close')}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 3l10 10M13 3L3 13" />
        </svg>
      </button>
    </div>
  )
}
function ShortcutList() {
  return (
    <dl className="pad keys">
      {Object.values(shortcuts).map(({ keys, label }) => (
        <div key={label} style={{ display: 'contents' }}>
          <dt>{label}</dt>
          <dd>
            {keys.map((k) => (
              <kbd key={k}>{k}</kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}
function App() {
  const [state, set] = useState<State>(),
    [snap, snapshot] = useState<{ id: string; status: Status }>(),
    [error, fail] = useState(''),
    [busy, task] = useState(''),
    [progress, report] = useState(''),
    [logs, record] = useState<string[]>([]),
    [loading, load] = useState(false)
  const [popup, menu] = useState<Popup>(),
    [form, prompt] = useState<Form>(),
    [modal, show] = useState(''),
    [left, drag] = useState<number>(),
    [view, setView] = useState<View>('changes'),
    [notice, notify] = useState<Notice>(),
    [switcher, openSwitcher] = useState<SwitcherAnchor>(),
    [fetched, setFetched] = useState<Record<string, number>>({}),
    [, tick] = useState(0)
  const close = useCallback(() => menu(undefined), [])
  const dismiss = useCallback(() => notify(undefined), [])
  const active = state?.repos[0],
    id = active?.id ?? '',
    prefs = state?.prefs,
    status = snap?.id === id ? snap.status : undefined
  const sidebarDragOrigin = useRef(0)
  const serial = useRef(0),
    lock = useRef(''),
    pending = useRef(false),
    current = useRef(id)
  current.current = id
  function log(s: string) {
    record((prev) => [`${new Date().toLocaleTimeString()}  ${s.slice(0, 6000)}`, ...prev.slice(0, 199)])
  }
  const problem = useCallback((e: unknown) => {
    const msg = errorText(e)
    fail(msg)
    log(msg)
  }, [])
  const refresh = useCallback(
    async (force = true) => {
      if (!id || !state?.version || lock.current || (!force && pending.current)) return
      const token = ++serial.current
      pending.current = true
      if (force) load(true)
      try {
        const s = await api.run(id, { op: 'status' })
        if (token === serial.current) {
          snapshot((old) =>
            !force && old?.id === id && JSON.stringify(old.status) === JSON.stringify(s)
              ? old
              : { id, status: s },
          )
        }
      } catch (e) {
        if (token === serial.current) {
          snapshot(undefined)
          problem(e)
        }
      } finally {
        if (token === serial.current) {
          load(false)
          pending.current = false
        }
      }
    },
    [id, state?.version, problem],
  )
  useEffect(() => {
    void refresh()
    const focus = () => {
      if (!pending.current) void refresh(true)
    }
    window.addEventListener('focus', focus)
    const timer = setInterval(() => {
      if (document.hasFocus()) void refresh(false)
    }, 6000)
    return () => {
      serial.current++
      pending.current = false
      load(false)
      clearInterval(timer)
      window.removeEventListener('focus', focus)
    }
  }, [refresh, active?.path])
  useEffect(
    () =>
      api.progress((key, line) => {
        if (key === current.current || !key) {
          report(line)
          log(line)
        }
      }),
    [],
  )
  async function manage(a: Action) {
    if (lock.current) return
    const quiet = a.op === 'prefs' || a.op === 'star' || a.op === 'open' || a.op === 'revealFile'
    if (!quiet) {
      lock.current = a.op
      task(a.op === 'clone' ? '克隆中' : '处理中')
      report('')
      fail('')
    }
    try {
      const result = await api.manage(a)
      set(result)
      if (!quiet && result.repos[0]?.id === id && result.version === state?.version) {
        lock.current = ''
        void refresh()
      }
    } catch (e) {
      problem(e)
    } finally {
      if (!quiet) {
        lock.current = ''
        task('')
      }
    }
  }
  useEffect(() => {
    void manage({ op: 'load' })
  }, [])
  useEffect(() => {
    if (prefs) {
      document.documentElement.dataset.theme = prefs.theme
      document.documentElement.dataset.accent = prefs.accent
      document.documentElement.dataset.density = prefs.density
      document.documentElement.style.fontSize = prefs.font + 'px'
    }
  }, [prefs])
  /** Runs a Git command; resolves to Git's output, or null when it failed. */
  async function write(c: Command): Promise<string | null> {
    if (lock.current || !id) return null
    lock.current = c.op
    serial.current++
    pending.current = false
    load(false)
    task(opNames[c.op] ?? c.op)
    report('')
    fail('')
    log(`${active?.name} · ${c.op}`)
    try {
      const result = await api.run(id, c)
      const output = typeof result === 'string' ? result : ''
      log(`${opNames[c.op] ?? c.op} 完成 ${output}`)
      if (c.op === 'fetch' || c.op === 'pull') setFetched((f) => ({ ...f, [id]: Date.now() }))
      return output
    } catch (e) {
      problem(e)
      return null
    } finally {
      lock.current = ''
      task('')
      void refresh(false)
    }
  }
  function save(prefs: Partial<Prefs>) {
    void manage({ op: 'prefs', prefs })
  }
  /** Applies the theme at once and, motion permitting, reveals it in a circle from the button. */
  function switchTheme(theme: Prefs['theme'], from: HTMLElement) {
    const root = document.documentElement
    const apply = () => {
      root.dataset.theme = theme
    }
    save({ theme })
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply()
    const r = from.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    const transition = document.startViewTransition(apply)
    transition.ready
      .then(() =>
        root.animate(
          { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 420, easing: 'cubic-bezier(0.2, 0, 0, 1)', pseudoElement: '::view-transition-new(root)' },
        ),
      )
      .catch(() => {})
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      notify({ message: '已复制到剪贴板' })
    } catch (e) {
      notify({ message: `复制失败 ${e}` })
    }
  }
  function doRefresh() {
    fail('')
    if (id && state?.version) void refresh()
    else void manage({ op: 'load' })
  }
  const addActions: SwitcherAction[] = [
    { label: '打开已有仓库…', icon: FolderOpen, keys: keyLabel('open'), run: () => manage({ op: 'add' }) },
    { label: '初始化新仓库…', icon: FolderPlus, run: () => manage({ op: 'init' }) },
    {
      label: '克隆远程仓库…',
      icon: CloudDownload,
      run: () =>
        prompt({
          title: '克隆仓库',
          fields: [{ label: '远程地址', hint: urlHint + ' 下一步选择空目录。' }],
          confirm: '选择目录',
          submit: ([url]) => manage({ op: 'clone', url }),
        }),
    },
  ]
  const add: Options = addActions.map((a): Options[number] => [a.label, a.run])
  const width = left ?? prefs?.left ?? 240
  const ready = !!status && !busy
  function switchView(next: View) {
    setView(next)
    if (prefs?.middle === 0) save({ middle: 360 })
  }
  const refreshKey = useRef(doRefresh)
  refreshKey.current = doRefresh
  useEffect(() => api.onShortcut(() => refreshKey.current()), [])
  useShortcuts({
    refresh: doRefresh,
    changes: () => status && switchView('changes'),
    history: () => status && switchView('history'),
    stageAll: () => {
      const files = status?.changes.filter((c) => !c.conflict && c.y !== '.').map((c) => c.path) ?? []
      if (ready && files.length && files.length <= 5000) void write({ op: 'stage', files })
    },
    stash: () => {
      if (ready && status.changes.length) stashPrompt(prompt, write, true)
    },
    newBranch: () => ready && branchPrompt(prompt, write),
    sidebar: () => save({ left: width ? 0 : 240 }),
    open: () => !busy && state?.version && manage({ op: 'add' }),
    settings: () => show('设置'),
    help: () => show('快捷键'),
    nextFile: () => nav('file', 1),
    prevFile: () => nav('file', -1),
    nextHunk: () => nav('hunk', 1),
    prevHunk: () => nav('hunk', -1),
  })
  // Keeps relative times such as "上次获取 3 分钟前" current.
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [])
  /** Secondary actions of one repository, shown as a menu where the switcher was. */
  function repoActions(r: Repo, x: number, y: number) {
    const items: Options = [
      ...(r.id === id ? [] : ([['切换到此仓库', () => manage({ op: 'visit', id: r.id })]] as Options)),
      [r.star ? '取消收藏' : '收藏', () => manage({ op: 'star', id: r.id })],
      ['在资源管理器中显示', () => manage({ op: 'open', id: r.id })],
      ['复制路径', () => copy(r.path)],
      ['重新定位…', () => manage({ op: 'locate', id: r.id })],
      ['从列表移除（不删除文件）', () => manage({ op: 'forget', id: r.id }), 'danger'],
    ]
    openSwitcher(undefined)
    menu({ x, y, items })
  }
  function toggleSwitcher(e: React.MouseEvent<HTMLElement>) {
    if (switcher) return openSwitcher(undefined)
    menu(undefined)
    const r = e.currentTarget.getBoundingClientRect()
    openSwitcher({ left: r.left, bottom: r.bottom, width: r.width })
  }
  const ui = {
    prefs: prefs!,
    save,
    copy: (text: string) => void copy(text),
    reveal: (path: string) => void manage({ op: 'revealFile', id, path }),
  }
  const remoteOps = [
    { op: 'fetch', label: 'Fetch', icon: CloudDownload, count: 0, hint: '获取远程更新，不修改工作区' },
    { op: 'pull', label: 'Pull', icon: ArrowDownToLine, count: status?.behind ?? 0, hint: '快进拉取上游提交' },
    { op: 'push', label: 'Push', icon: ArrowUpFromLine, count: status?.ahead ?? 0, hint: '推送当前分支' },
  ] as const
  return (
    <>
      <header className="bar" aria-label="仓库工具栏">
        <Logo />
        <button
          title={`切换侧栏 (${keyLabel('sidebar')})`}
          aria-label="切换侧栏"
          aria-pressed={width > 0}
          onClick={() => save({ left: width ? 0 : 240 })}
        >
          <PanelLeft />
        </button>
        <button
          className="repo"
          title={active?.path ?? '选择仓库'}
          aria-label={`当前仓库 ${active?.name ?? '未选择'}，切换仓库`}
          data-switcher-trigger
          aria-haspopup="dialog"
          aria-expanded={!!switcher}
          onClick={toggleSwitcher}
        >
          <strong>{active?.name ?? '选择仓库'}</strong>
          {status && (
            <span className="chip" data-kind="local" title={status.branch || undefined}>
              <GitBranch />
              <span>{status.branch || '未提交'}</span>
            </span>
          )}
          <ChevronDown />
        </button>
        <button title="添加或克隆仓库" aria-label="添加或克隆仓库" onClick={(e) => menu(menuAt(e, add))}>
          <Plus />
        </button>
        <span className="separator" aria-hidden="true" />
        {status && !status.remotes.length ? (
          <button
            className="sync add-remote"
            disabled={!!busy}
            title="尚未配置远程仓库：添加后即可 Fetch、Pull、Push"
            onClick={() => remotePrompt(prompt, write)}
          >
            <Globe />
            <span className="remote-label">添加远程</span>
          </button>
        ) : (
        remoteOps.map(({ op, label, icon: Icon, count, hint }) => (
          <button
            key={op}
            className={'sync' + (op === 'push' && count ? ' ready' : '') + (busy === label ? ' running' : '')}
            disabled={!!busy || !status?.remotes.length}
            aria-label={label + (count ? `，${count} 个提交` : '')}
            title={`${label} · ${status?.remotes.length ? hint : '请先添加远程仓库'}`}
            onClick={(e) =>
              status!.remotes.length === 1
                ? void write({ op, remote: status!.remotes[0].name })
                : menu(
                    menuAt(
                      e,
                      status!.remotes.map(({ name }) => [`${label} · ${name}`, () => void write({ op, remote: name })]),
                    ),
                  )
            }
          >
            {busy === label ? <RefreshCw className="spin" /> : <Icon />}
            <span className="remote-label">{label}</span>
            {!!count && <span className="badge accent">{count}</span>}
          </button>
        ))
        )}
        <div className="spacer" />
        <button
          title={`刷新 (${keyLabel('refresh')})`}
          aria-label="刷新"
          disabled={!!busy || loading}
          onClick={doRefresh}
        >
          <RefreshCw />
        </button>
        <button title={`快捷键 (${keyLabel('help')})`} aria-label="快捷键" onClick={() => show('快捷键')}>
          <Keyboard />
        </button>
        <button title={`设置 (${keyLabel('settings')})`} aria-label="设置" onClick={() => show('设置')}>
          <Settings />
        </button>
        <WindowControls onError={fail} />
      </header>
      {(error || state?.warning) && (
        <div className="alert" role="alert">
          <AlertCircle />
          <span className="selectable">{error || state?.warning}</span>
          {id && !status && (
            <button className="secondary" onClick={() => manage({ op: 'locate', id })}>
              重新定位
            </button>
          )}
          <button
            className="secondary"
            onClick={() => {
              show('')
              void manage({ op: 'load' })
            }}
          >
            重试
          </button>
          {error && (
            <button title="关闭错误" aria-label="关闭错误" onClick={() => fail('')}>
              <X />
            </button>
          )}
        </div>
      )}
      <div className="desk">
        {state && width > 0 && (
          <>
            <nav className="nav" style={{ width }}>
              <Sidebar
                state={state}
                status={status}
                manage={manage}
                write={write}
                popup={menu}
                prompt={prompt}
                add={add}
                copy={copy}
              />
            </nav>
            <div
              className="divider"
              tabIndex={0}
              role="separator"
              aria-label="调整侧栏"
              aria-orientation="vertical"
              onKeyDown={(e) => {
                if (['ArrowLeft', 'ArrowRight'].includes(e.key))
                  save({ left: Math.max(180, Math.min(500, width + (e.key === 'ArrowLeft' ? -10 : 10))) })
              }}
              onPointerDown={(e) => {
                const nav = e.currentTarget.previousElementSibling!
                sidebarDragOrigin.current = e.clientX - nav.getBoundingClientRect().width
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  drag(Math.max(180, Math.min(500, Math.round(e.clientX - sidebarDragOrigin.current))))
              }}
              onLostPointerCapture={() => {
                if (left) {
                  save({ left })
                  drag(undefined)
                }
              }}
            />
          </>
        )}
        {state && width === 0 && (
          <nav className="rail" aria-label="快捷导航">
            <button title={`展开侧栏 (${keyLabel('sidebar')})`} aria-label="展开侧栏" onClick={() => save({ left: 240 })}>
              <PanelLeft />
            </button>
            {status && (
              <>
                <span className="rail-line" aria-hidden="true" />
                <button
                  title={`工作区 (${keyLabel('changes')})`}
                  aria-label="工作区视图"
                  aria-pressed={view === 'changes'}
                  onClick={() => switchView('changes')}
                >
                  <Files />
                  {!!status.changes.length && <span className="dot" aria-hidden="true" />}
                </button>
                <button
                  title={`历史 (${keyLabel('history')})`}
                  aria-label="历史视图"
                  aria-pressed={view === 'history'}
                  onClick={() => switchView('history')}
                >
                  <History />
                </button>
                <span className="rail-line" aria-hidden="true" />
                <button
                  title={`新建分支 (${keyLabel('newBranch')})`}
                  aria-label="新建分支…"
                  disabled={!ready}
                  onClick={() => branchPrompt(prompt, write)}
                >
                  <GitBranchPlus />
                </button>
                <button
                  title={`储藏全部更改 (${keyLabel('stash')})`}
                  aria-label="储藏全部更改…"
                  disabled={!ready || !status.changes.length}
                  onClick={() => stashPrompt(prompt, write, true)}
                >
                  <Archive />
                </button>
              </>
            )}
          </nav>
        )}
        {status && prefs ? (
          <Ui.Provider value={ui}>
          <Workspace
            key={id}
            id={id}
            status={status}
            busy={!!busy}
            write={write}
            middle={prefs.middle}
            resize={(middle) => save({ middle: Math.round(middle) })}
            view={view}
            setView={switchView}
            prompt={prompt}
            notify={notify}
          />
          </Ui.Provider>
        ) : (
          <Welcome
            state={state}
            failed={!!id && !!error}
            loading={!state || ((loading || !!busy) && !!id)}
            busy={!!busy}
            add={add}
            manage={manage}
            settings={() => show('设置')}
            shortcuts={() => show('快捷键')}
          />
        )}
      </div>
      <footer className="statusbar">
        <span className="branch">
          <GitBranch />
          {status ? `${status.detached ? '分离 HEAD · ' : ''}${status.branch || '未提交'}` : '未打开仓库'}
        </span>
        {status && (
          <span title={status.upstream ? `上游 ${status.upstream}` : '当前分支没有上游'}>
            {status.upstream
              ? `${status.upstream} · ${status.ahead || status.behind ? `↑${status.ahead} ↓${status.behind}` : '已同步'}`
              : '无上游'}
          </span>
        )}
        <div className="spacer" />
        {status && (
          <button
            className="summary"
            data-dirty={!!status.changes.length}
            aria-label="查看工作区更改"
            title={status.changes.length ? `${status.changes.length} 个文件有改动，单击查看` : '工作区没有改动'}
            onClick={() => switchView('changes')}
          >
            {status.changes.length ? <span className="dot" aria-hidden="true" /> : <CircleCheck />}
            {status.changes.length ? `${status.changes.length} 个改动` : '干净'}
          </button>
        )}
        {status && !!status.remotes.length && (
          <span title="本次运行中最近一次 Fetch 或 Pull 的时间">
            {fetched[id] ? `上次获取 ${relativeTime(new Date(fetched[id]).toISOString())}` : '本次未获取'}
          </span>
        )}
        <span className={'outcome' + (busy ? ' busy' : error ? ' failed' : '')} aria-live="polite">
          {busy ? (
            <>
              <span className="spinner" aria-hidden="true" />
              {`${busy} ${progress}`}
            </>
          ) : loading ? (
            '刷新中…'
          ) : error ? (
            <>
              <CircleAlert />
              操作失败
            </>
          ) : (
            logs[0]?.split('\n')[0].replace(/^.*? {2}/, '') || ''
          )}
        </span>
        {busy && (
          <button onClick={() => api.cancel(lock.current === 'clone' ? '' : id).catch(problem)}>
            取消任务
          </button>
        )}
        <button title="操作日志" onClick={() => show('操作日志')}>
          <Terminal />
          日志
        </button>
      </footer>
      {switcher && state && (
        <RepoSwitcher
          anchor={switcher}
          repos={state.repos}
          current={{ id, status }}
          actions={addActions}
          load={(rid) => api.run(rid, { op: 'status' })}
          close={() => openSwitcher(undefined)}
          onSwitch={(r) => manage({ op: 'visit', id: r.id })}
          onStar={(r) => manage({ op: 'star', id: r.id })}
          onLocate={(r) => manage({ op: 'locate', id: r.id })}
          onForget={(r) => manage({ op: 'forget', id: r.id })}
          onMore={repoActions}
        />
      )}
      {popup && <Menu popup={popup} close={close} />}
      {form && <Prompt form={form} close={() => prompt(undefined)} />}
      {notice && <Toast notice={notice} close={dismiss} />}
      {modal && (
        <Dialog title={modal} close={() => show('')}>
          {modal === '操作日志' ? (
            <pre className="logs selectable">{logs.join('\n\n') || '本次会话暂无操作'}</pre>
          ) : modal === '快捷键' ? (
            <ShortcutList />
          ) : (
            prefs && (
              <div className="pad settings">
                <section>
                  <h3>外观</h3>
                  <div className="settings-card">
                    <div className="settings-row">
                      <div className="settings-text">
                        <strong>主题</strong>
                        <small>跟随系统时随 Windows 深浅色自动切换</small>
                      </div>
                      <Segmented
                        label="外观"
                        value={prefs.theme}
                        onChange={switchTheme}
                        options={[
                          ['system', '跟随系统'],
                          ['light', '浅色'],
                          ['dark', '深色'],
                        ]}
                      />
                    </div>
                    <div className="settings-row">
                      <div className="settings-text">
                        <strong>界面字号</strong>
                        <small>调整整个界面的文字大小</small>
                      </div>
                      <Select
                        label="界面字号"
                        value={prefs.font}
                        onChange={(font) => save({ font })}
                        onPreview={(font) => {
                          document.documentElement.style.fontSize = (font ?? prefs.font) + 'px'
                        }}
                        options={fontSizes}
                      />
                    </div>
                    <div className="settings-row">
                      <div className="settings-text">
                        <strong>强调色</strong>
                        <small>按钮、选中项和焦点的颜色</small>
                      </div>
                      <div className="swatches" role="radiogroup" aria-label="强调色">
                        {accents.map(([value, label, color]) => (
                          <button
                            key={value}
                            role="radio"
                            aria-checked={prefs.accent === value}
                            aria-label={label}
                            title={label}
                            style={{ '--swatch': color } as React.CSSProperties}
                            onClick={() => save({ accent: value })}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-text">
                        <strong>界面密度</strong>
                        <small>紧凑模式下列表行和差异行更矮，可同时看到更多内容</small>
                      </div>
                      <Segmented
                        label="界面密度"
                        value={prefs.density}
                        onChange={(density) => save({ density })}
                        options={[
                          ['comfortable', '舒适'],
                          ['compact', '紧凑'],
                        ]}
                      />
                    </div>
                  </div>
                </section>
                <section>
                  <h3>Git</h3>
                  <div className="settings-card">
                    <div className="settings-row settings-git">
                      <div className="settings-text">
                        <strong>Git 可执行文件</strong>
                        {state.git ? (
                          <code className="selectable" title={state.git}>
                            {state.git}
                          </code>
                        ) : (
                          <small>使用系统 PATH 中的 git</small>
                        )}
                        <small className={state.version ? undefined : 'settings-warn'}>
                          {state.version || state.warning}
                        </small>
                      </div>
                      <div className="settings-actions">
                        <button
                          className="secondary"
                          disabled={!state.git}
                          title={state.git ? '改回系统 PATH 中的 git' : '当前已在使用系统 Git'}
                          onClick={() => manage({ op: 'resetGit' })}
                        >
                          使用系统 Git
                        </button>
                        <button className="secondary" onClick={() => manage({ op: 'chooseGit' })}>
                          选择程序…
                        </button>
                      </div>
                    </div>
                  </div>
                  {error && <div className="settings-error selectable" role="alert">{error}</div>}
                </section>
              </div>
            )
          )}
        </Dialog>
      )}
    </>
  )
}
window.addEventListener('dragstart', (e) => {
  if ((e.target as Element).closest('img,a,svg')) e.preventDefault()
})
window.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey || e.metaKey) e.preventDefault()
  },
  { passive: false },
)
window.addEventListener('contextmenu', (e) => {
  if (!(e.target as Element).closest('input,textarea,.selectable,[contenteditable=true]')) e.preventDefault()
})
// Ctrl+A: native in text fields; inside a focused selectable block (diff, log) it selects only
// that block; anywhere else it does nothing instead of highlighting the whole window.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyA') return
  const target = e.target as HTMLElement
  if (target.closest('input:not([type=checkbox],[type=radio]),textarea,[contenteditable=true]')) return
  e.preventDefault()
  const block = target.closest('.selectable')
  if (!block) return window.getSelection()?.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(block)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
})
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
  const list = (e.target as Element).closest('[data-list]')
  if (!list) return
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(
    (b) => b.offsetWidth,
  )
  const i = buttons.indexOf(e.target as HTMLButtonElement)
  if (i >= 0) {
    e.preventDefault()
    buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus()
  }
})
createRoot(document.getElementById('root')!).render(<App />)
