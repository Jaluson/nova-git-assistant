import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Archive,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
  FileDiff,
  Files,
  GitCommitHorizontal,
  History,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Undo2,
} from 'lucide-react'
import type { Change, Command, Status } from '../../shared/ipc'
import { PathLabel, WorkspaceDiff } from './WorkspaceDiff'
import { createPortal } from 'react-dom'
import { Menu, Segmented, menuAt, type Form, type Notice, type Option, type Popup } from './components'
import { ActionButton, HistoryView, type Action, type Context } from './History'
import { keyLabel } from './shortcuts'
import './workspace.css'

export type View = 'changes' | 'history'
type Props = {
  id: string
  status: Status
  busy: boolean
  write: (c: Command) => Promise<string | null>
  middle: number
  resize: (width: number) => void
  view: View
  setView: (view: View) => void
  prompt: (f: Form) => void
  notify: (n: Notice) => void
}
type ActiveMenu = Popup & { status: Status; busy: boolean }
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

/** Prompts for an optional stash message, then stashes. Shared with the keyboard shortcut. */
export function stashPrompt(prompt: (f: Form) => void, write: Props['write'], untracked: boolean) {
  prompt({
    title: untracked ? '储藏全部更改（含未跟踪文件）' : '储藏已跟踪的更改',
    hint: '储藏后工作区会恢复到最近一次提交，稍后可在侧栏“储藏”中恢复。',
    fields: [{ label: '说明', optional: true }],
    confirm: '储藏',
    submit: ([message]) => void write({ op: 'stashPush', untracked, message }),
  })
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
        run: () => void write({ op: index ? 'unstage' : 'stage', files }),
      },
    ]
    const tracked = changes.filter((c) => c.y !== '?' && !c.conflict).map((c) => c.path)
    if (!index && tracked.length)
      list.push({
        label: all ? `丢弃全部已跟踪更改（${tracked.length}）` : '丢弃更改',
        icon: <Undo2 />,
        danger: true,
        disabled: busy || hasConflict || tracked.length > 5000,
        run: () => void write({ op: 'discard', files: tracked }),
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
          {title}
          <span className="badge">{items.length}</span>
        </button>
        {items.length > 0 && actions(items, true).map((a) => <ActionButton key={a.label} action={a} />)}
      </div>
      {!fold && (
        <div data-list>
          {items.map((c) => {
            const code = c.conflict ? 'U' : index ? c.x : c.y
            const buttons = actions([c])
            return (
              <div className="ws-row ws-change" key={c.path} data-current={selected === c.path}>
                <button
                  className="ws-main"
                  title={`${labels[code] || code} · ${c.oldPath ? `${c.oldPath} → ` : ''}${c.path}\n双击${index ? '取消暂存' : '暂存'}`}
                  aria-pressed={selected === c.path}
                  onClick={() => select(c.path)}
                  onDoubleClick={() => {
                    const action = actions([c])[0]
                    if (!action.disabled) action.run()
                  }}
                  onContextMenu={(e) => context(e, [...buttons, copy(c.path, '复制路径')])}
                >
                  <b className="st" data-code={code} aria-label={labels[code] || code}>
                    {code}
                  </b>
                  <PathLabel path={c.path} oldPath={index ? c.oldPath : undefined} />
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

const commitHash = (output: string) => /^\[[^\]]*? ([0-9a-f]{7,})\]/m.exec(output)?.[1]

function CommitForm({
  id,
  status,
  busy,
  write,
  count,
  conflict,
  committed,
}: {
  id: string
  status: Status
  count: number
  conflict: boolean
  committed: (hash: string | undefined, subject: string, amended: boolean) => void
} & Pick<Props, 'busy' | 'write'>) {
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [amend, setAmend] = useState(false)
  const [prefill, setPrefill] = useState<string>()
  const pushed = !!status.upstream && status.ahead === 0
  const canAmend = !!status.head && !pushed
  const message = summary.trim() + (body.trim() ? '\n\n' + body.trim() : '')
  const disabled = busy || conflict || !summary.trim() || (!amend && !count) || (amend && !canAmend)
  const length = [...summary.trim()].length
  async function toggleAmend(next: boolean) {
    setAmend(next)
    if (!next) {
      if (prefill !== undefined && message === prefill) {
        setSummary('')
        setBody('')
      }
      setPrefill(undefined)
      return
    }
    if (summary.trim() || body.trim() || !status.head) return
    try {
      const detail = await window.nova.run(id, { op: 'detail', hash: status.head })
      const [first, ...rest] = detail.message.split('\n')
      setSummary((s) => s || first)
      setBody((b) => b || rest.join('\n').trim())
      setPrefill(detail.message.trim())
    } catch {
      // Prefill is a convenience; the user can still type the message.
    }
  }
  async function submit() {
    if (disabled) return
    const sent = message
    const output = await write({ op: 'commit', message: sent, amend })
    if (output === null) return
    committed(commitHash(output), summary.trim(), amend)
    setSummary((s) => (s.trim() + (body.trim() ? '\n\n' + body.trim() : '') === sent ? '' : s))
    setBody('')
    setAmend(false)
    setPrefill(undefined)
  }
  const keys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }
  return (
    <form
      className="ws-form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="ws-summary-field">
        <input
          value={summary}
          aria-label="提交摘要"
          placeholder={amend ? '修改后的提交摘要' : '提交摘要（必填）'}
          maxLength={4096}
          onChange={(e) => setSummary(e.target.value)}
          onKeyDown={keys}
        />
        <span
          className="ws-count"
          data-level={length > 72 ? 'over' : length > 50 ? 'warn' : undefined}
          title="摘要建议不超过 50 个字符，最多 72 个"
        >
          {length}
        </span>
      </div>
      <textarea
        value={body}
        aria-label="详细描述"
        placeholder="详细描述（可选）"
        maxLength={4096}
        rows={2}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={keys}
      />
      <div className="ws-row ws-form-foot">
        <label
          className="ws-check"
          title={
            !status.head
              ? '还没有提交'
              : pushed
                ? '最新提交已推送到上游，修改它需要强制推送，因此不提供'
                : '用当前暂存内容和新信息替换最近一次提交'
          }
        >
          <input
            type="checkbox"
            checked={amend}
            disabled={!canAmend || busy}
            onChange={(e) => void toggleAmend(e.target.checked)}
          />
          修改上次提交
        </label>
        <small>
          {conflict ? '请先解决冲突' : count ? `已暂存 ${count} 个文件` : amend ? '仅修改提交信息' : '请先暂存文件'}
        </small>
        <button className="primary" disabled={disabled} title={`${amend ? '修改提交' : '提交'} (${keyLabel('commit')})`}>
          <GitCommitHorizontal />
          {amend ? '修改提交' : '提交'}
        </button>
      </div>
    </form>
  )
}

export default function Workspace(props: Props) {
  const { id, status, busy, write, middle, resize, view, setView, prompt, notify } = props
  const history = view === 'history'
  const [selected, select] = useState<{ path: string; index: boolean }>()
  const [menu, show] = useState<ActiveMenu>()
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef(status)
  latest.current = status
  const paneDragOrigin = useRef(0)
  const [drag, setDrag] = useState<number>()
  const width = drag ?? middle
  const close = useCallback(() => show(undefined), [])
  const context: Context = (e, actions) => {
    const items = actions.flatMap((a): Option[] =>
      Array.isArray(a) ? [a] : a.disabled ? [] : [a.danger ? [a.label, a.run, 'danger'] : [a.label, a.run]],
    )
    const popup = menuAt(e, items)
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
          notify({ message: '已复制到剪贴板' })
        } catch (error) {
          notify({ message: `复制失败 ${error}` })
        }
      },
    }
  }
  function committed(hash: string | undefined, subject: string, amended: boolean) {
    notify({
      message: `${amended ? '已修改提交' : '已提交'} ${hash ?? ''} ${subject}`,
      action:
        !amended && hash
          ? [
              '撤销',
              () => {
                const head = latest.current.head
                if (head?.startsWith(hash)) void write({ op: 'undoCommit', hash: head })
                else notify({ message: '最新提交已变化，无法撤销' })
              },
            ]
          : undefined,
    })
  }
  function layout(list: ReactNode, detail: ReactNode) {
    const clamp = (value: number) =>
      Math.max(240, Math.min(900, (root.current?.clientWidth ?? 1200) - 210, Math.round(value)))
    return (
      <>
        <div className="ws-pane" style={{ width: width || 40 }}>
          <div className="ws-bar ws-tabs">
            {!!width && (
              <Segmented
                label="视图"
                value={history ? 'history' : 'changes'}
                onChange={setView}
                options={[
                  [
                    'changes',
                    <>
                      <Files />
                      工作区
                      {!!status.changes.length && <span className="badge accent">{status.changes.length}</span>}
                    </>,
                    `工作区 (${keyLabel('changes')})`,
                  ],
                  [
                    'history',
                    <>
                      <History />
                      历史
                    </>,
                    `历史 (${keyLabel('history')})`,
                  ],
                ]}
              />
            )}
            {!!width && !history && (
              <button
                className="ws-tool"
                title={`储藏更改 (${keyLabel('stash')})`}
                aria-label="储藏更改"
                disabled={busy || !status.changes.length}
                onClick={(e) =>
                  context(e, [
                    ['储藏已跟踪的更改…', () => stashPrompt(prompt, write, false)],
                    ['储藏全部（含未跟踪）…', () => stashPrompt(prompt, write, true)],
                  ])
                }
              >
                <Archive />
              </button>
            )}
            <button
              className="ws-toggle ws-tool"
              title={width ? '折叠列表' : '展开列表'}
              aria-label={width ? '折叠列表' : '展开列表'}
              onClick={() => resize(width ? 0 : 360)}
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
                  : 360
                : e.key === 'ArrowLeft' && width <= 240
                  ? 0
                  : clamp(width + (e.key === 'ArrowLeft' ? -20 : 20)),
            )
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            const pane = e.currentTarget.previousElementSibling!
            paneDragOrigin.current = e.clientX - pane.getBoundingClientRect().width
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              const next = e.clientX - paneDragOrigin.current
              setDrag(next < 100 ? 0 : clamp(next))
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
  // [ and ] step through the changed files in list order.
  const order = [
    ...[...conflicts, ...work].map((c) => ({ path: c.path, index: false })),
    ...staged.map((c) => ({ path: c.path, index: true })),
  ]
  const step = useRef<(by: number) => void>(undefined)
  step.current = (by) => {
    if (history || !order.length) return
    const i = order.findIndex((o) => o.path === selected?.path && o.index === selected.index)
    const next = order[i < 0 ? (by > 0 ? 0 : order.length - 1) : (i + by + order.length) % order.length]
    select(next)
    requestAnimationFrame(() =>
      root.current?.querySelector('.ws-file[aria-pressed="true"], .ws-file[data-current="true"]')?.scrollIntoView({ block: 'nearest' }),
    )
  }
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step: by } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind === 'file') step.current?.(by)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  }, [])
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
              {status.changes.length ? (
                <>
                  {!!conflicts.length && group('冲突', conflicts)}
                  {group('未暂存', work)}
                  {group('已暂存', staged, true)}
                </>
              ) : (
                <div className="ws-empty">
                  <CircleCheck aria-hidden="true" className="ok" />
                  <strong>工作区干净</strong>
                  <span>
                    没有待提交的更改
                    {status.stashes.length ? `，另有 ${status.stashes.length} 条储藏可在侧栏恢复` : ''}。
                  </span>
                </div>
              )}
            </div>
            <CommitForm
              id={id}
              status={status}
              count={staged.length}
              conflict={!!conflicts.length}
              busy={busy}
              write={write}
              committed={committed}
            />
          </>,
          current && !history ? (
            <WorkspaceDiff
              id={id}
              status={status}
              path={current.path}
              oldPath={selected.index ? current.oldPath : undefined}
              side={selected.index ? 'index' : 'work'}
              menu={context}
            />
          ) : (
            <div className="ws-empty">
              <FileDiff aria-hidden="true" />
              <strong>{status.changes.length ? '选择文件查看差异' : '暂无更改'}</strong>
              {!!status.changes.length && <span>单击查看差异，双击暂存或取消暂存。</span>}
            </div>
          ),
        )}
      </div>
      {history && (
        <div className="ws-view">
          <HistoryView {...{ id, status, layout, context, copy, write, prompt }} />
        </div>
      )}
      {menu &&
        menu.status === status &&
        menu.busy === busy &&
        createPortal(<Menu popup={menu} close={close} />, document.body)}
    </div>
  )
}
