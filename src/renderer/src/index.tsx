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
  FolderOpen,
  FolderPlus,
  GitFork,
  Plus,
  ChevronDown,
  AlertCircle,
  X,
} from 'lucide-react'
import type { Action, Command, Prefs, State, Status } from '../../shared/ipc'
import { Menu, Dialog, Prompt, menuAt, type Options, type Form, type Popup } from './components'
import Sidebar, { urlHint } from './Sidebar'
import Workspace from './Workspace'
import './styles/tokens.css'
const api = window.nova
function errorText(e: unknown) {
  return String(e)
    .replace(/^.*?Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '')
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
    [left, drag] = useState<number>()
  const close = useCallback(() => menu(undefined), [])
  const active = state?.repos[0],
    id = active?.id ?? '',
    prefs = state?.prefs,
    status = snap?.id === id ? snap.status : undefined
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
    const quiet = a.op === 'prefs' || a.op === 'star' || a.op === 'open'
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
      document.documentElement.style.fontSize = prefs.font + 'px'
    }
  }, [prefs])
  async function write(c: Command) {
    if (lock.current || !id) return false
    lock.current = c.op
    serial.current++
    pending.current = false
    load(false)
    task(c.op)
    report('')
    fail('')
    log(`${active?.name} · ${c.op}`)
    try {
      const result = await api.run(id, c)
      log(`${c.op} 完成 ${typeof result === 'string' ? result : ''}`)
      return true
    } catch (e) {
      problem(e)
      return false
    } finally {
      lock.current = ''
      task('')
      void refresh(false)
    }
  }
  function save(prefs: Partial<Prefs>) {
    void manage({ op: 'prefs', prefs })
  }
  const add: Options = [
    ['打开已有仓库', () => manage({ op: 'add' })],
    ['初始化仓库', () => manage({ op: 'init' })],
    [
      '克隆仓库…',
      () =>
        prompt({
          title: '克隆仓库',
          fields: ['远程地址'],
          hint: urlHint + ' 下一步选择空目录。',
          submit: ([url]) => manage({ op: 'clone', url }),
        }),
    ],
  ]
  const buttons = [FolderOpen, FolderPlus, GitFork]
  const width = left ?? prefs?.left ?? 230
  return (
    <>
      <header className="bar">
        <button title="切换侧栏" onClick={() => save({ left: width ? 0 : 230 })}>
          <PanelLeft />
        </button>
        <button
          className="repo"
          title={active?.path ?? '选择仓库'}
          onClick={(e) =>
            menu(
              menuAt(e, [
                ...(state?.repos ?? []).map(
                  (r) =>
                    [r.name + ' — ' + r.path, () => manage({ op: 'visit', id: r.id })] as [
                      string,
                      () => void,
                    ],
                ),
                ...add,
              ]),
            )
          }
        >
          <FolderOpen />
          <span>{active?.name ?? '选择仓库'}</span>
          <ChevronDown />
        </button>
        <button title="添加或克隆" onClick={(e) => menu(menuAt(e, add))}>
          <Plus />
        </button>
        <i />
        {(['fetch', 'pull', 'push'] as const).map((op, i) => {
          const Icon = [CloudDownload, ArrowDownToLine, ArrowUpFromLine][i]
          return (
            <button
              key={op}
              disabled={!!busy || !status?.remotes.length}
              title={status?.remotes.length ? '选择远程仓库' : '请先添加远程仓库'}
              onClick={(e) =>
                menu(
                  menuAt(
                    e,
                    status!.remotes.map(({ name }) => [
                      op + ' · ' + name,
                      () => write({ op, remote: name }),
                    ]),
                  ),
                )
              }
            >
              <Icon />
              {['Fetch', 'Pull', 'Push'][i]}
            </button>
          )
        })}
        <div className="spacer" />
        <button
          title="刷新"
          disabled={!!busy || loading}
          onClick={() => {
            fail('')
            if (id && state?.version) void refresh()
            else void manage({ op: 'load' })
          }}
        >
          <RefreshCw />
        </button>
        <button title="设置" onClick={() => show('设置')}>
          <Settings />
        </button>
      </header>
      {(error || state?.warning) && (
        <div className="alert">
          <AlertCircle />
          <span className="selectable">{error || state?.warning}</span>
          {id && <button onClick={() => manage({ op: 'locate', id })}>重新定位</button>}
          <button
            onClick={() => {
              show('')
              void manage({ op: 'load' })
            }}
          >
            重试
          </button>
          {error && (
            <button title="关闭错误" onClick={() => fail('')}>
              <X />
            </button>
          )}
        </div>
      )}
      <div className="desk">
        {state && width > 0 && (
          <>
            <div className="nav" style={{ width }}>
              <Sidebar
                state={state}
                status={status}
                manage={manage}
                write={write}
                popup={menu}
                prompt={prompt}
                add={add}
              />
            </div>
            <div
              className="divider"
              tabIndex={0}
              role="separator"
              aria-label="调整侧栏"
              aria-orientation="vertical"
              onKeyDown={(e) => {
                if (['ArrowLeft', 'ArrowRight'].includes(e.key))
                  save({ left: Math.max(170, Math.min(500, width + (e.key === 'ArrowLeft' ? -10 : 10))) })
              }}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  drag(Math.max(170, Math.min(500, e.clientX)))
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
        {status && prefs ? (
          <Workspace
            key={id}
            id={id}
            status={status}
            busy={!!busy}
            write={write}
            middle={prefs.middle}
            resize={(middle) => save({ middle: Math.round(middle) })}
          />
        ) : (
          <div className="start">
            <section>
              <div className="brand">
                <GitFork />
                <strong>Nova-Git 助手</strong>
              </div>
              <p>
                {busy || loading
                  ? '正在读取仓库…'
                  : id
                    ? '无法读取仓库，请检查路径和 Git 配置。'
                    : '从本地目录或远程地址开始'}
              </p>
              {add.map(([name, fn], i) => {
                const Icon = buttons[i]
                return (
                  <button key={name} onClick={fn} disabled={!state?.version || !!busy}>
                    <Icon />
                    {name}
                  </button>
                )
              })}
              <button onClick={() => show('设置')}>
                <Settings />
                配置 Git
              </button>
            </section>
          </div>
        )}
      </div>
      <div className="statusbar">
        <GitBranch />
        <span>{status ? `${status.detached ? '分离 HEAD · ' : ''}${status.branch}` : '未打开仓库'}</span>
        {status && (
          <span>
            {status.upstream ? `${status.upstream} ↑${status.ahead} ↓${status.behind}` : '无上游'}
          </span>
        )}
        <div className="spacer" />
        <span className="outcome">
          {busy
            ? `${busy} ${progress}`
            : loading
              ? '刷新中'
              : error
                ? '操作失败'
                : logs[0]?.split('\n')[0] || state?.version}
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
      </div>
      {popup && <Menu popup={popup} close={close} />}{' '}
      {form && <Prompt form={form} close={() => prompt(undefined)} />}
      {modal && (
        <Dialog title={modal} close={() => show('')}>
          {modal === '操作日志' ? (
            <pre className="logs">{logs.join('\n\n') || '本次会话暂无操作'}</pre>
          ) : (
            prefs && (
              <div className="pad">
                <label>
                  外观
                  <select
                    value={prefs.theme}
                    onChange={(e) => save({ theme: e.target.value as Prefs['theme'] })}
                  >
                    <option value="system">跟随系统</option>
                    <option value="light">浅色</option>
                    <option value="dark">深色</option>
                  </select>
                </label>
                <label>
                  界面字号
                  <select value={prefs.font} onChange={(e) => save({ font: Number(e.target.value) })}>
                    {[12, 13, 14, 15, 16, 17, 18].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <strong>Git 可执行文件</strong>
                <div className="selectable">
                  {state.git || '系统 PATH'}
                  <br />
                  {state.version || state.warning}
                </div>
                <footer>
                  <button onClick={() => manage({ op: 'resetGit' })}>使用系统 Git</button>
                  <button className="primary" onClick={() => manage({ op: 'chooseGit' })}>
                    选择程序…
                  </button>
                </footer>
                {error && <div className="selectable">{error}</div>}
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
  if (!(e.target as Element).closest('input,textarea,pre,code,.selectable,[contenteditable=true]'))
    e.preventDefault()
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
