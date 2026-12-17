import { useCallback, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Files,
  GitCommitHorizontal,
  History,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Undo2,
} from 'lucide-react'
import type { Change, Command, Commit, Status } from '../../shared/ipc'
import { commitGraph } from './commitGraph'
import { useRead, WorkspaceDiff } from './WorkspaceDiff'
import { createPortal } from 'react-dom'
import { Menu, menuAt, type Popup } from './components'
import './workspace.css'

type Props = {
  id: string
  status: Status
  busy: boolean
  write: (c: Command) => Promise<boolean>
  middle: number
  resize: (width: number) => void
}
type Action = { label: string; icon: ReactNode; run: () => void; disabled?: boolean; danger?: boolean }
type ActiveMenu = Popup & { status: Status; busy: boolean }
type Context = (event: MouseEvent<HTMLElement>, actions: Action[]) => void
const labels: Record<string, string> = {
  M: '修改',
  A: '新增',
  D: '删除',
  R: '重命名',
  C: '复制',
  T: '类型变化',
  '?': '未跟踪',
  U: '冲突',
}
const short = (hash: string) => hash.slice(0, 8)

function ActionButton({ action }: { action: Action }) {
  return (
    <button
      type="button"
      title={action.label}
      aria-label={action.label}
      className={action.danger ? 'ws-danger' : ''}
      disabled={action.disabled}
      onClick={action.run}
    >
      {action.icon}
    </button>
  )
}

function ChangeGroup({
  title,
  items,
  index = false,
  busy,
  write,
  selected,
  select,
  context,
  copy,
  hasConflict,
}: {
  hasConflict: boolean
  title: string
  items: Change[]
  index?: boolean
  selected: string
  select: (path: string) => void
  context: Context
  copy: (text: string, label: string) => Action
} & Pick<Props, 'busy' | 'write'>) {
  const [fold, setFold] = useState(false)
  const actions = (changes: Change[], all = false): Action[] => {
    const files = changes.map((c) => c.path)
    const disabled = busy || !files.length || files.length > 5000 || (index && hasConflict)
    const prefix = all ? '全部' : ''
    const list: Action[] = [
      {
        label: prefix + (index ? '取消暂存' : '暂存'),
        icon: index ? <Minus /> : <Plus />,
        disabled,
        run: () => write({ op: index ? 'unstage' : 'stage', files }),
      },
    ]
    const tracked = changes.filter((c) => c.y !== '?' && !c.conflict).map((c) => c.path)
    if (!index && tracked.length)
      list.push({
        label: all ? `丢弃全部已跟踪更改（${tracked.length}）` : '丢弃更改',
        icon: <Undo2 />,
        danger: true,
        disabled: busy || hasConflict || tracked.length > 5000,
        run: () => write({ op: 'discard', files: tracked }),
      })
    return list
  }
  return (
    <div className="ws-group">
      <div className="ws-row ws-groupbar">
        <button
          className="ws-main"
          aria-expanded={!fold}
          onClick={() => setFold(!fold)}
          onContextMenu={(e) => context(e, actions(items, true))}
        >
          {fold ? <ChevronRight /> : <ChevronDown />}
          {title} <small>{items.length}</small>
        </button>
        {items.length > 0 && actions(items, true).map((a) => <ActionButton key={a.label} action={a} />)}
      </div>
      {!fold && (
        <div data-list>
          {items.map((c) => {
            const code = c.conflict ? 'U' : index ? c.x : c.y
            const name = c.oldPath ? `${c.oldPath} → ${c.path}` : c.path
            const buttons = actions([c])
            return (
              <div className="ws-row" key={c.path} data-current={selected === c.path}>
                <button
                  className="ws-main"
                  title={`${labels[code] || code} · ${name}`}
                  aria-pressed={selected === c.path}
                  onClick={() => select(c.path)}
                  onDoubleClick={() => {
                    const action = actions([c])[0]
                    if (!action.disabled) action.run()
                  }}
                  onContextMenu={(e) => context(e, [...buttons, copy(c.path, '复制路径')])}
                >
                  <b className="ws-kind" data-code={code}>
                    {code}
                  </b>
                  <span className="ws-clip">{name}</span>
                </button>
                {buttons.map((a) => (
                  <ActionButton key={a.label} action={a} />
                ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function CommitForm({
  busy,
  write,
  count,
  conflict,
}: { count: number; conflict: boolean } & Pick<Props, 'busy' | 'write'>) {
  const [message, set] = useState('')
  const disabled = busy || conflict || !count || !message.trim()
  async function submit() {
    if (!disabled && (await write({ op: 'commit', message: message.trim() })))
      set((current) => (current === message ? '' : current))
  }
  return (
    <form
      className="ws-form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <textarea
        value={message}
        aria-label="提交信息"
        placeholder="提交信息"
        maxLength={4096}
        rows={3}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void submit()
          }
        }}
      />
      <div className="ws-row">
        <small>{conflict ? '请先解决冲突' : count ? `已暂存 ${count} 个文件` : '请先暂存文件'}</small>
        <button className="primary" disabled={disabled} title="Ctrl + Enter">
          <GitCommitHorizontal />
          提交
        </button>
      </div>
    </form>
  )
}

function HistoryRows({
  list,
  selected,
  choose,
  context,
  copy,
}: {
  list: Commit[]
  selected?: string
  choose: (hash: string) => void
  context: Context
  copy: (text: string, label: string) => Action
}) {
  const graph = useMemo(() => commitGraph(list), [list])
  const x = (lane: number) => 10 + lane * 14
  return (
    <div data-list className="ws-history" style={{ minWidth: x(graph.width) + 120 }}>
      {list.map((c, i) => {
        const row = graph.rows[i]
        const cx = x(row.lane)
        const parents = c.parents.map(short).join(', ') || '无'
        return (
          <button
            key={c.hash}
            className="ws-commit"
            aria-pressed={selected === c.hash}
            data-current={selected === c.hash}
            title={`${c.subject}\n${c.author} · ${c.date}\n${c.hash}\n父提交 ${parents}`}
            onClick={() => choose(c.hash)}
            onContextMenu={(e) => context(e, [copy(c.hash, '复制提交哈希'), copy(c.subject, '复制标题')])}
          >
            <svg className="ws-graph" aria-hidden="true" style={{ width: x(graph.width) }} height="48">
              <title>{`${short(c.hash)} · 父提交 ${parents}`}</title>
              {row.through.map((l) => (
                <path key={l} d={`M${x(l)} 0v48`} />
              ))}
              {row.incoming && <path d={`M${cx} 0v24`} />}
              {row.targets.map((l) => (
                <path key={'p' + l} d={`M${cx} 24C${cx} 40 ${x(l)} 32 ${x(l)} 48`} />
              ))}
              {row.external && <path d={`M${cx} 24v19`} strokeDasharray="3 3" />}
              <circle cx={cx} cy={24} r={5} />
            </svg>
            <span className="ws-summary">
              <span className="ws-clip">
                {c.refs && <strong>{c.refs} </strong>}
                {c.subject || '（无标题）'}
              </span>
              <small className="ws-clip">
                {short(c.hash)} · {c.author} · {c.date.slice(0, 10)}
              </small>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function CommitDetail({
  id,
  status,
  commit,
  copy,
  context,
}: { commit: Commit; copy: (text: string, label: string) => Action; context: Context } & Pick<
  Props,
  'id' | 'status'
>) {
  const { data, message } = useRead(id, status, { op: 'detail', hash: commit.hash })
  const [path, select] = useState('')
  return (
    <>
      <div className="ws-info" tabIndex={0}>
        <div className="ws-row">
          <code className="selectable ws-clip">{commit.hash}</code>
          <ActionButton action={copy(commit.hash, '复制提交哈希')} />
        </div>
        <small className="selectable">
          {commit.author} · {commit.date}
        </small>
        {commit.refs && <div className="selectable">{commit.refs}</div>}
        {!!commit.parents.length && (
          <div className="ws-row ws-parents">
            <small>父提交</small>
            {commit.parents.map((hash) => (
              <button key={hash} title={`复制 ${hash}`} onClick={copy(hash, '复制父提交哈希').run}>
                {short(hash)}
              </button>
            ))}
          </div>
        )}
        {message ||
          (data && (
            <>
              <div className="ws-row">
                <div className="selectable ws-message">{data.message}</div>
                <ActionButton action={copy(data.message, '复制提交信息')} />
              </div>
              <small>更改的文件 · {data.files.length}</small>
              <div data-list>
                {data.files.map((file) => (
                  <button
                    className="ws-file"
                    key={file}
                    data-current={file === path}
                    aria-pressed={file === path}
                    onClick={() => select(file)}
                    onContextMenu={(e) => context(e, [copy(file, '复制路径')])}
                  >
                    <Files />
                    <span className="ws-clip" title={file}>
                      {file}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ))}
      </div>
      {data && path && data.files.includes(path) ? (
        <WorkspaceDiff id={id} status={status} path={path} hash={commit.hash} side="commit" />
      ) : (
        !!data?.files.length && <div className="ws-note">选择文件查看差异</div>
      )}
    </>
  )
}

function HistoryView({
  id,
  status,
  copy,
  context,
  layout,
}: {
  copy: (text: string, label: string) => Action
  context: Context
  layout: (list: ReactNode, detail: ReactNode) => ReactNode
} & Pick<Props, 'id' | 'status'>) {
  const [input, setInput] = useState('')
  const [page, update] = useState<{ query: string; status: Status; previous: Commit[] }>({
    query: '',
    status,
    previous: [],
  })
  const [selected, choose] = useState('')
  if (page.status !== status) update({ ...page, status, previous: [] })
  const { data, message } = useRead(id, status, {
    op: 'history',
    query: page.query,
    skip: page.previous.length,
  })
  const list = useMemo(
    () => Array.from(new Map([...page.previous, ...(data ?? [])].map((c) => [c.hash, c])).values()),
    [page.previous, data],
  )
  const commit = list.find((c) => c.hash === selected) ?? list[0]
  return layout(
    <>
      <form
        className="ws-search"
        onSubmit={(e) => {
          e.preventDefault()
          update({ query: input.trim(), status, previous: [] })
          choose('')
        }}
      >
        <input
          type="search"
          aria-label="搜索提交"
          placeholder="搜索提交"
          value={input}
          maxLength={256}
          onChange={(e) => {
            setInput(e.target.value)
            if (!e.target.value) update({ query: '', status, previous: [] })
          }}
        />
        <button title="搜索" aria-label="搜索">
          <Search />
        </button>
      </form>
      <div className="ws-scroll" key={page.query}>
        <HistoryRows list={list} selected={commit?.hash} choose={choose} context={context} copy={copy} />
        {message ||
          (!list.length ? (
            <div className="ws-note">{page.query ? '没有匹配的提交' : '暂无提交'}</div>
          ) : data?.length === 50 ? (
            <button className="ws-more" onClick={() => update({ ...page, previous: list })}>
              加载更多
            </button>
          ) : (
            <div className="ws-note">已显示全部提交</div>
          ))}
      </div>
    </>,
    commit && (
      <CommitDetail
        key={commit.hash}
        id={id}
        status={status}
        commit={commit}
        context={context}
        copy={copy}
      />
    ),
  )
}

export default function Workspace(props: Props) {
  const { id, status, busy, write, middle, resize } = props
  const [history, toggle] = useState(false)
  const [selected, select] = useState<{ path: string; index: boolean }>()
  const [menu, show] = useState<ActiveMenu>()
  const [notice, notify] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number>()
  const width = drag ?? middle
  const close = useCallback(() => show(undefined), [])
  const context: Context = (e, actions) => {
    const popup = menuAt(
      e,
      actions.filter((a) => !a.disabled).map((a) => [a.label, a.run]),
    )
    if (popup.items.length) {
      e.currentTarget.focus()
      show({ ...popup, status, busy })
    }
  }
  function copy(text: string, label: string): Action {
    return {
      label,
      icon: <Copy />,
      run: async () => {
        try {
          await navigator.clipboard.writeText(text)
          notify('已复制')
        } catch (error) {
          notify(`复制失败 ${error}`)
        }
      },
    }
  }
  function layout(list: ReactNode, detail: ReactNode) {
    const clamp = (value: number) =>
      Math.max(215, Math.min(900, (root.current?.clientWidth ?? 1200) - 210, Math.round(value)))
    return (
      <>
        <div className="ws-pane" style={{ width: width || 36 }}>
          <div className="ws-bar">
            {!!width && (
              <>
                <button aria-pressed={!history} onClick={() => toggle(false)}>
                  <Files />
                  工作区
                </button>
                <button aria-pressed={history} onClick={() => toggle(true)}>
                  <History />
                  历史
                </button>
              </>
            )}
            <button
              className="ws-toggle"
              title={width ? '折叠列表' : '展开列表'}
              aria-label={width ? '折叠列表' : '展开列表'}
              onClick={() => resize(width ? 0 : 350)}
            >
              {width ? <PanelLeftClose /> : <PanelLeftOpen />}
            </button>
          </div>
          <div className="ws-body" hidden={!width}>
            {list}
          </div>
        </div>
        <div
          role="separator"
          aria-label="列表宽度"
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemax={900}
          tabIndex={0}
          className="ws-resizer"
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return
            e.preventDefault()
            e.stopPropagation()
            resize(
              e.key === 'Enter'
                ? width
                  ? 0
                  : 350
                : e.key === 'ArrowLeft' && width <= 215
                  ? 0
                  : clamp(width + (e.key === 'ArrowLeft' ? -20 : 20)),
            )
          }}
          onPointerDown={(e) => {
            if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId) && root.current) {
              const next = e.clientX - root.current.getBoundingClientRect().left
              setDrag(next < 90 ? 0 : clamp(next))
            }
          }}
          onPointerUp={() => {
            if (drag !== undefined) resize(drag)
            setDrag(undefined)
          }}
          onPointerCancel={() => setDrag(undefined)}
        />
        <div className="ws-detail">{detail}</div>
      </>
    )
  }
  const conflicts = status.changes.filter((c) => c.conflict)
  const staged = status.changes.filter((c) => !c.conflict && c.x !== '.' && c.x !== '?')
  const work = status.changes.filter((c) => !c.conflict && c.y !== '.')
  const current =
    selected && (selected.index ? staged : [...conflicts, ...work]).find((c) => c.path === selected.path)
  const group = (title: string, items: Change[], index = false) => (
    <ChangeGroup
      hasConflict={!!conflicts.length}
      {...{ title, items, index, busy, write, copy, context }}
      selected={selected?.index === index ? selected.path : ''}
      select={(path) => select({ path, index })}
    />
  )
  return (
    <div className="ws-root" ref={root}>
      <div className="ws-view" hidden={history}>
        {layout(
          <>
            <div className="ws-scroll">
              {!!conflicts.length && group('冲突', conflicts)}
              {group('未暂存', work)}
              {group('已暂存', staged, true)}
              {!status.changes.length && (
                <div className="ws-note">
                  <Check /> 工作区干净
                </div>
              )}
            </div>
            <CommitForm count={staged.length} conflict={!!conflicts.length} busy={busy} write={write} />
          </>,
          current && !history ? (
            <WorkspaceDiff
              id={id}
              status={status}
              path={current.path}
              side={selected.index ? 'index' : 'work'}
            />
          ) : (
            <>
              <div className="ws-bar">文件差异</div>
              <div className="ws-note">{status.changes.length ? '选择文件查看差异' : '暂无更改'}</div>
            </>
          ),
        )}
      </div>
      {history && (
        <div className="ws-view">
          <HistoryView {...{ id, status, layout, context, copy }} />
        </div>
      )}
      {menu &&
        menu.status === status &&
        menu.busy === busy &&
        createPortal(<Menu popup={menu} close={close} />, document.body)}
      {notice && (
        <button role="status" className="ws-notice" onClick={() => notify('')}>
          {notice} ×
        </button>
      )}
    </div>
  )
}
