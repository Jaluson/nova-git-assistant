import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
  FileDiff,
  FileX,
  GitCommitHorizontal,
  History,
  ListTree,
  Minus,
  PanelLeftClose,
  PanelBottom,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Rows3,
  Search,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react'
import type { Action as ManageAction, Change, Command, LineCount, Status } from '../../shared/ipc'
import { PathLabel, Stat, WorkspaceDiff, useRead } from './WorkspaceDiff'
import { ConflictView } from './conflict/ConflictView'
import { Insights, type InsightTarget } from './Insights'
import { sideName } from '../../shared/sides'
import { askRecovery } from './history/Recovery'
import { createPortal } from 'react-dom'
import { Menu, MiddleText, Segmented, Ui, grouped, lbl, menuAt, type Form, type Notice, type Option, type Popup } from './components'
import { ActionButton, HistoryView, type Action, type Context } from './History'
import type { HistoryPanel } from './history/types'
import { blank, type Filters } from './history/filters'
import { expectAbove } from './history/motion'
import { CommitAssist } from './history/CommitAssist'
import { addCoAuthor, applyType, parseConventional, suggestTypes, type Person } from './commitMessage'
import { worktreePrompt } from './Sidebar'
import type { TagRemotes } from './useTagRemotes'
import { keyLabel } from './shortcuts'
import { Onboarding } from './Onboarding'
import { readStored, usePersisted, writeStored } from './persist'
import { duration } from './motion'
import { flipRoot, useFlipAcross } from './flip'
import { isStaged, splitPath } from './format'
import { ignoreRule } from '../../shared/ignoreRule'
import { Ago } from './Ago'
import { T, useTx, useTxPrimary } from './i18n'
import { Stage } from './Stage'
import './workspace.css'

export type View = 'changes' | 'history' | 'insights'
/** Puts a list and its detail on screen; the view passes both, the workspace owns the divider and its place. */
export type Layout = (list: ReactNode, detail: ReactNode, options?: { of?: 'changes' | 'history'; full?: boolean }) => ReactNode
type Props = {
  id: string
  status: Status
  busy: boolean
  /** Conventional-commit hints in the commit form (the commitLint preference). */
  commitLint?: boolean
  write: (c: Command) => Promise<string | null>
  manage: (a: ManageAction) => void
  middle: number
  resize: (width: number) => void
  view: View
  setView: (view: View) => void
  /** Branches the history is limited to; cleared with setHistoryScope(undefined). */
  historyScope?: string[]
  setHistoryScope?: (names?: string[]) => void
  /** A commit the history selects when it receives (or already shows) this object. */
  historyReveal?: { hash: string }
  /** What the remotes were last found to have of the tags (the sidebar and the history share one answer). */
  tagRemotes: TagRemotes
  prompt: (f: Form) => void
  notify: (n: Notice) => void
  problem: (e: unknown) => void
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
/** Above this many changed files bulk actions are disabled and long lists are cut short. */
const MANY = 5000
const PAGE = 400
const operations: Record<string, string> = { merge: '合并', 'cherry-pick': '拣选', revert: '还原', rebase: '变基' }

/** Prompts for an optional stash message, then stashes. Shared with the keyboard shortcut. */
export function stashPrompt(prompt: (f: Form) => void, write: Props['write'], untracked: boolean, files?: string[]) {
  prompt({
    title: files ? '储藏所选文件' : untracked ? '储藏全部更改（含未跟踪文件）' : '储藏已跟踪的更改',
    hint: files
      ? '只有这些文件会恢复到最近一次提交，稍后可在侧栏“储藏”中恢复。'
      : '储藏后工作区会恢复到最近一次提交，稍后可在侧栏“储藏”中恢复。',
    fields: [{ label: '说明', optional: true }],
    confirm: '储藏',
    submit: ([message]) => void write({ op: 'stashPush', untracked, message, ...(files?.length && { files: files as [string, ...string[]] }) }),
  })
}

type Marks = { group: string; paths: string[] }
type Drag = 'work' | 'index'
const dragType = (from: Drag) => 'application/x-nova-' + from

function ChangeGroup({
  title,
  items,
  index = false,
  conflict = false,
  busy,
  write,
  manage,
  id,
  selected,
  select,
  context,
  copy,
  hasConflict,
  tree,
  marks,
  mark,
  counts,
  inspect,
  sides,
  stash,
  recover,
}: {
  sides: Status['sides']
  /** Asks for a message, then stashes only these files. */
  stash: (files: string[]) => void
  /** Opens the list of discarded changes. */
  recover: () => void
  hasConflict: boolean
  title: string
  items: Change[]
  index?: boolean
  conflict?: boolean
  id: string
  selected: string
  select: (path: string) => void
  context: Context
  copy: (text: string, label: string) => Action
  tree: boolean
  marks: string[]
  mark: (paths: string[]) => void
  /** Added and removed lines per path in this list. */
  counts: Map<string, LineCount>
  /** Opens a file's history or blame in the history view. */
  inspect?: (panel: HistoryPanel) => void
} & Pick<Props, 'busy' | 'write' | 'manage'>) {
  const t = useTx()
  const ui = useContext(Ui)!
  const [fold, setFold] = usePersisted('ws-fold:' + title, false)
  const [limit, setLimit] = useState(PAGE)
  const [over, setOver] = useState(false)
  const anchor = useRef('')
  // Rows that stage, unstage or get discarded slide to their new place instead of jumping.
  const group = useRef<HTMLDivElement>(null)
  useFlipAcross(group)
  const dropFrom: Drag = index ? 'work' : 'index'
  /** The rows an action applies to: the marked rows when the clicked one is among them, else just it. */
  const targets = (c: Change) => (marks.includes(c.path) && marks.length > 1 ? items.filter((i) => marks.includes(i.path)) : [c])
  const actions = (changes: Change[], all = false): Action[] => {
    const files = changes.map((c) => c.path)
    const disabled = busy || !files.length || files.length > MANY || (index && hasConflict)
    const selectedMany = !all && changes.length > 1
    const list: Action[] = [
      {
        label: conflict
          ? all
            ? '全部标记为已解决'
            : selectedMany
              ? '所选标记为已解决'
              : '标记为已解决'
          : index
            ? all
              ? '全部取消暂存'
              : selectedMany
                ? '所选取消暂存'
                : '取消暂存'
            : all
              ? '全部暂存'
              : selectedMany
                ? '所选暂存'
                : '暂存',
        icon: index ? <Minus /> : <Plus />,
        disabled,
        run: () => void write({ op: index ? 'unstage' : 'stage', files }),
      },
    ]
    const tracked = changes.filter((c) => c.y !== '?' && !c.conflict).map((c) => c.path)
    if (!index && tracked.length)
      list.push({
        label: all
          ? lbl('丢弃全部已跟踪更改（{count}）', { count: tracked.length })
          : selectedMany
            ? lbl('丢弃所选（{count}）', { count: tracked.length })
            : '丢弃更改',
        icon: <Undo2 />,
        danger: true,
        disabled: busy || hasConflict || tracked.length > MANY,
        run: () => void write({ op: 'discard', files: tracked }),
      })
    return list
  }
  /** Context-menu-only actions: conflict sides and moving untracked files to the Recycle Bin. */
  const more = (c: Change): (Action | Option)[] => {
    const list: (Action | Option)[] = []
    const rows = targets(c)
    if (conflict) {
      const files = rows.map((r) => r.path)
      list.push(
        ...(['ours', 'theirs'] as const).map((side): Action => {
          const { text, vars } = sideName(sides, side)
          return {
            label: lbl('整个文件使用：{name}', { name: t(text, vars) }),
            icon: null,
            disabled: busy,
            run: () => void write({ op: side === 'ours' ? 'resolveOurs' : 'resolveTheirs', files }),
          }
        }),
      )
    }
    if (!conflict && !hasConflict && !busy && rows.length <= MANY)
      list.push([rows.length > 1 ? lbl('储藏所选的 {count} 个文件…', { count: rows.length }) : '只储藏这个文件…', () => stash(rows.map((r) => r.path))])
    if (rows.length === 1 && (index ? c.x : c.y) !== 'D') list.push(['在外部编辑器中打开', () => ui.edit(c.path)])
    if (!index && !conflict && rows.every((r) => r.y === '?')) {
      const files = rows.map((r) => r.path) as [string, ...string[]]
      const run = (what: 'file' | 'extension' | 'folder') => () => void write({ op: 'ignore', files, what })
      const [dir, name] = splitPath(c.path)
      const extension = ignoreRule(c.path, 'extension') && '*' + name.slice(name.lastIndexOf('.'))
      list.push([
        '忽略',
        rows.length > 1
          ? [[lbl('这 {count} 个文件', { count: rows.length }), run('file')]]
          : [
              [lbl('此文件（{name}）', { name }), run('file')],
              ...(extension ? ([[lbl('所有 {ext} 文件', { ext: extension }), run('extension')]] as Option[]) : []),
              ...(dir ? ([[lbl('整个文件夹（{dir}）', { dir }), run('folder')]] as Option[]) : []),
            ],
      ])
      if (rows.length === 1) list.push(['移到回收站…', () => manage({ op: 'trash', id, path: c.path }), 'danger'])
    }
    // A file Git already has a history for: not untracked and not newly added.
    if (inspect && rows.length === 1 && !conflict && c.y !== '?' && c.x !== 'A') {
      list.push(['查看文件历史', () => inspect({ kind: 'fileHistory', path: c.oldPath ?? c.path })])
      list.push(['逐行追溯（Blame）', () => inspect({ kind: 'blame', path: c.path })])
    }
    return list
  }
  const click = (e: React.MouseEvent, c: Change) => {
    if (e.ctrlKey || e.metaKey) {
      mark(marks.includes(c.path) ? marks.filter((p) => p !== c.path) : [...marks, c.path])
      anchor.current = c.path
    } else if (e.shiftKey && anchor.current) {
      const from = items.findIndex((i) => i.path === anchor.current)
      const to = items.findIndex((i) => i.path === c.path)
      if (from >= 0 && to >= 0)
        mark(items.slice(Math.min(from, to), Math.max(from, to) + 1).map((i) => i.path))
    } else {
      mark([])
      anchor.current = c.path
      select(c.path)
    }
  }
  const key = (e: React.KeyboardEvent, c: Change) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    const list = actions(targets(c))
    if (e.key === ' ') {
      e.preventDefault()
      if (!list[0].disabled) list[0].run()
    } else if (e.key === 'Delete' && list[1] && !list[1].disabled) {
      e.preventDefault()
      list[1].run()
    }
  }
  const dragStart = (e: DragEvent, c: Change) => {
    if (conflict) return e.preventDefault()
    const files = targets(c).map((t) => t.path)
    e.dataTransfer.setData(dragType(index ? 'index' : 'work'), JSON.stringify(files))
    e.dataTransfer.effectAllowed = 'move'
  }
  const accepts = (e: DragEvent) => !conflict && !busy && e.dataTransfer.types.includes(dragType(dropFrom))
  const row = (c: Change) => {
    const code = c.conflict ? 'U' : index ? c.x : c.y
    const buttons = actions([c])
    const marked = marks.includes(c.path)
    const where = (c.oldPath && index ? `${c.oldPath} → ` : '') + c.path
    return (
      <div
        className="ws-row ws-change"
        key={c.path}
        data-flip={c.path}
        data-current={selected === c.path}
        data-marked={marked || undefined}
        draggable={!conflict}
        onDragStart={(e) => dragStart(e, c)}
      >
        <button
          className="ws-main"
          title={[
            `${t(labels[code] || code)} · ${where}`,
            t('单击查看差异 · 双击{action} · Ctrl/Shift 多选 · 空格暂存或取消 · 可拖到另一组', {
              action: index ? '取消暂存' : '暂存',
            }),
          ].join('\n')}
          aria-pressed={selected === c.path}
          onClick={(e) => click(e, c)}
          onKeyDown={(e) => key(e, c)}
          onDoubleClick={() => {
            const action = actions(targets(c))[0]
            if (!action.disabled) action.run()
          }}
          onContextMenu={(e) => context(e, [...actions(targets(c)), ...more(c), copy(c.path, '复制路径')])}
        >
          <b className="st" data-code={code} aria-label={t(labels[code] || code)}>
            {code}
          </b>
          <PathLabel path={c.path} oldPath={index ? c.oldPath : undefined} bare={tree} />
          {!c.conflict && counts.get(c.path) && (
            <Stat added={counts.get(c.path)!.added} removed={counts.get(c.path)!.removed} />
          )}
        </button>
        {buttons.map((a) => (
          <ActionButton key={JSON.stringify(a.label)} action={a} />
        ))}
      </div>
    )
  }
  const shown = items.slice(0, limit)
  const folders = useMemo(() => {
    if (!tree) return undefined
    const map = new Map<string, Change[]>()
    for (const c of shown) {
      const dir = splitPath(c.path)[0].replace(/\/$/, '')
      map.set(dir, [...(map.get(dir) ?? []), c])
    }
    return [...map]
  }, [tree, shown])
  return (
    <div
      className="ws-group"
      ref={group}
      data-over={over || undefined}
      onDragOver={(e) => {
        if (!accepts(e)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
      }}
      onDrop={(e) => {
        setOver(false)
        if (!accepts(e)) return
        e.preventDefault()
        try {
          const files = JSON.parse(e.dataTransfer.getData(dragType(dropFrom))) as string[]
          if (Array.isArray(files) && files.every((f) => typeof f === 'string') && files.length)
            void write({ op: index ? 'stage' : 'unstage', files })
        } catch {
          // Not something this app dragged.
        }
      }}
    >
      <div className="ws-row ws-groupbar" data-flip={title + '\n'}>
        <button
          className="ws-main"
          aria-expanded={!fold}
          onClick={() => setFold(!fold)}
          onContextMenu={(e) => context(e, [...actions(items, true), ...(index || conflict ? [] : (['-', ['找回丢弃的更改…', recover]] as Option[]))])}
        >
          {fold ? <ChevronRight /> : <ChevronDown />}
          <T>{title}</T>
          <span className="badge">{items.length}</span>
        </button>
        {items.length > 0 && actions(marks.length > 1 ? items.filter((i) => marks.includes(i.path)) : items, marks.length < 2).map((a) => <ActionButton key={JSON.stringify(a.label)} action={a} />)}
      </div>
      {!fold && (
        <div data-list>
          {folders
            ? folders.map(([dir, rows]) => (
                <div key={dir} className="ws-dirgroup">
                  <div className="ws-dirhead" data-flip={title + '\n' + dir} title={dir || t('仓库根目录')}>
                    {dir ? <MiddleText text={dir} /> : <T>（根目录）</T>}
                    <span className="badge">{rows.length}</span>
                  </div>
                  {rows.map(row)}
                </div>
              ))
            : shown.map(row)}
          {items.length > limit && (
            <button className="ws-more" onClick={() => setLimit(limit + PAGE)}>
              <T vars={{ count: items.length - limit }}>{'显示更多（还有 {count} 个）'}</T>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

const commitHash = (output: string) => /^\[[^\]]*? ([0-9a-f]{7,})\]/m.exec(output)?.[1]
const types = ['feat', 'fix', 'docs', 'refactor', 'perf', 'test', 'chore']

function CommitForm({
  id,
  status,
  busy,
  write,
  count,
  conflict,
  committed,
  commitLint,
  prompt,
}: {
  id: string
  status: Status
  count: number
  conflict: boolean
  committed: (hash: string | undefined, subject: string, amended: boolean) => void
} & Pick<Props, 'busy' | 'write' | 'commitLint' | 'prompt'>) {
  const t = useTx()
  const tp = useTxPrimary()
  const draftKey = 'draft:' + id
  const [summary, setSummary] = useState(() => readStored(draftKey, { summary: '', body: '' }).summary ?? '')
  const [body, setBody] = useState(() => readStored(draftKey, { summary: '', body: '' }).body ?? '')
  const [amend, setAmend] = useState(false)
  const [prefill, setPrefill] = useState<string>()
  const [done, setDone] = useState(false)
  // A commit in flight shows a spinner.
  const [pending, setPending] = useState(false)
  const sending = useRef(false)
  const [menu, showMenu] = useState<Popup>()
  const [who, setWho] = useState({ name: '', email: '' })
  const pushed = !!status.upstream && status.ahead === 0
  const canAmend = !!status.head && !pushed
  const message = summary.trim() + (body.trim() ? '\n\n' + body.trim() : '')
  const disabled = busy || conflict || !status.identity || !summary.trim() || (!amend && !count) || (amend && !canAmend)
  const length = [...summary.trim()].length
  const remote = status.upstream?.split('/')[0] || status.remotes[0]?.name
  // The draft survives switching repositories and restarting; it is not written while an amend text is being edited.
  useEffect(() => {
    if (!amend) writeStored(draftKey, { summary, body })
  }, [draftKey, summary, body, amend])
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
  async function submit(push = false) {
    // The ref stops a second submit (Ctrl+Enter, or a double click) while the first one is still running.
    if (disabled || sending.current) return
    const sent = message
    const subject = summary.trim()
    sending.current = true
    setPending(true)
    let output: string | null
    try {
      output = await write({ op: 'commit', message: sent, amend })
    } finally {
      sending.current = false
      setPending(false)
    }
    if (output === null) return
    if (status.head) expectAbove(id, status.head)
    committed(commitHash(output), subject, amend)
    writeStored('recent-messages', [subject, ...readStored<string[]>('recent-messages', []).filter((m) => m !== subject)].slice(0, 8))
    setSummary((s) => (s.trim() + (body.trim() ? '\n\n' + body.trim() : '') === sent ? '' : s))
    setBody('')
    setAmend(false)
    setPrefill(undefined)
    writeStored(draftKey, { summary: '', body: '' })
    setDone(true)
    setTimeout(() => setDone(false), duration(1400))
    if (push && remote) await write({ op: 'push', remote })
  }
  const latest = useRef(message)
  latest.current = message
  const addAuthor = (person: Person) => {
    const [first = '', ...rest] = addCoAuthor(latest.current, person).split('\n')
    setSummary(first)
    setBody(rest.join('\n').replace(/^\n+/, ''))
  }
  /** Recent authors in a menu, which opens at once and fills in when they are read; anyone else by name and email. */
  async function pickAuthor(e: React.MouseEvent) {
    const other: Option = [
      '其他人…',
      () =>
        prompt({
          title: '添加协作者',
          fields: [
            { label: '姓名', validate: (v) => (/[<>]/.test(v) ? '姓名或邮箱含有无效字符' : '') },
            { label: '邮箱', validate: (v) => (/^[^\s<>]+@[^\s<>]+$/.test(v.trim()) ? '' : '例如 name@example.com') },
          ],
          confirm: '添加',
          submit: ([name, email]) => addAuthor({ name, email }),
        }),
    ]
    const first = menuAt(e, grouped([['读取中…', () => {}, 'muted']], [other]))
    showMenu(first)
    let people: Option[]
    try {
      people = (await window.nova.run(id, { op: 'authors' }))
        .filter((p) => addCoAuthor(latest.current, p) !== latest.current)
        .map((p) => [`${p.name} <${p.email}>`, () => addAuthor(p)])
    } catch {
      people = [['读取最近的作者失败', () => {}, 'muted']]
    }
    // Only this menu is filled in: not one opened since, and not one that is closing, which new items would open again.
    if (document.querySelector('.popup[data-leaving]')) return
    showMenu((now) => (now === first ? { ...first, items: grouped(people, [other]) } : now))
  }
  const keys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }
  const recent = readStored<string[]>('recent-messages', [])
  const type = parseConventional(summary).type
  // The types the staged files suggest come first.
  const typeChoices = () => [...new Set([...(commitLint ? suggestTypes(status.changes.filter(isStaged).map((c) => c.path)) : []), ...types])]
  /** What still has to happen before the commit, or what an amend without staged files does. */
  const why = conflict
    ? '请先解决冲突'
    : !status.identity
      ? '请先设置提交者'
      : count
        ? ''
        : amend
          ? '仅修改提交信息'
          : status.changes.length
            ? '请先暂存文件'
            : '没有可提交的更改'
  return (
    <form
      className="ws-form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {!status.identity && (
        <div className="ws-identity" role="group" aria-label={t('设置提交者')}>
          <strong>
            <T>先告诉 Git 你是谁</T>
          </strong>
          <small>
            <T>提交需要姓名和邮箱，将写入全局 Git 配置（仅保存在本机）。</T>
          </small>
          <input
            aria-label={t('姓名')}
            placeholder={tp('姓名')}
            value={who.name}
            maxLength={200}
            onChange={(e) => setWho({ ...who, name: e.target.value })}
          />
          <input
            aria-label={t('邮箱')}
            type="email"
            placeholder={tp('邮箱')}
            value={who.email}
            maxLength={200}
            onChange={(e) => setWho({ ...who, email: e.target.value })}
          />
          <button
            type="button"
            className="secondary"
            disabled={busy || !who.name.trim() || !/^\S+@\S+$/.test(who.email.trim())}
            onClick={() => void write({ op: 'setIdentity', name: who.name.trim(), email: who.email.trim() })}
          >
            <T>保存</T>
          </button>
        </div>
      )}
      <div className="ws-summary-field">
        <input
          value={summary}
          aria-label={t('提交摘要')}
          placeholder={amend ? tp('修改后的提交摘要') : tp('提交摘要（必填）')}
          maxLength={4096}
          onChange={(e) => setSummary(e.target.value)}
          onKeyDown={keys}
        />
        <span
          className="ws-count"
          data-level={length > 72 ? 'over' : length > 50 ? 'warn' : undefined}
          title={t('摘要建议不超过 50 个字符，最多 72 个')}
        >
          {length}/50
        </span>
        {!!recent.length && (
          <button
            type="button"
            className="ws-tool"
            title={t('最近的提交信息')}
            aria-label={t('最近的提交信息')}
            onClick={(e) =>
              showMenu(
                menuAt(
                  e,
                  recent.map((m): Option => [m, () => setSummary(m)]),
                ),
              )
            }
          >
            <History />
          </button>
        )}
      </div>
      <textarea
        value={body}
        aria-label={t('详细描述')}
        placeholder={tp('详细描述（可选）')}
        maxLength={4096}
        rows={2}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={keys}
      />
      <CommitAssist status={status} message={message} amend={amend} lint={!!commitLint} />
      <div className="ws-row ws-form-foot">
        <label
          className="ws-check"
          title={
            !status.head
              ? t('还没有提交')
              : pushed
                ? t('最新提交已推送到上游，修改它需要强制推送，因此不提供')
                : t('用当前暂存内容和新信息替换最近一次提交')
          }
        >
          <input
            type="checkbox"
            checked={amend}
            disabled={!canAmend || busy}
            onChange={(e) => void toggleAmend(e.target.checked)}
          />
          <T>修改上次提交</T>
        </label>
        <button
          type="button"
          className="ws-tool"
          aria-haspopup="menu"
          title={t('提交类型')}
          onClick={(e) =>
            showMenu(menuAt(e, typeChoices().map((name): Option => [name, () => setSummary(applyType(summary, name))])))
          }
        >
          {type ? <span>{type}</span> : <T>类型</T>}
          <ChevronDown aria-hidden="true" />
        </button>
        <button type="button" className="ws-tool" aria-haspopup="menu" onClick={(e) => void pickAuthor(e)}>
          <T>添加协作者</T>
        </button>
        <span className="ws-form-go">
          {why && (
            <small className="ws-form-why">
              <T>{why}</T>
            </small>
          )}
          <span className="ws-split">
            <button
              className="primary"
              data-done={done || undefined}
              aria-busy={pending || undefined}
              disabled={(disabled || pending) && !done}
              title={amend ? t('修改提交 ({keys})', { keys: keyLabel('commit') }) : t('提交 ({keys})', { keys: keyLabel('commit') })}
            >
              {pending ? <span className="spinner" aria-hidden="true" /> : done ? <Check className="tick" /> : <GitCommitHorizontal />}
              {done ? (
                <T>已提交</T>
              ) : amend ? (
                <T>修改提交</T>
              ) : count ? (
                count === 1 ? <T>提交 1 个文件</T> : <T vars={{ count }}>{'提交 {count} 个文件'}</T>
              ) : (
                <T>提交</T>
              )}
            </button>
            {!amend && !!remote && (
              <button
                type="button"
                className="primary ws-split-more"
                disabled={disabled}
                title={t('更多提交方式')}
                aria-label={t('更多提交方式')}
                onClick={(e) => showMenu(menuAt(e, [['提交并推送', () => void submit(true)]]))}
              >
                <ChevronDown />
              </button>
            )}
          </span>
        </span>
      </div>
      {menu && createPortal(<Menu popup={menu} close={() => showMenu(undefined)} />, document.body)}
    </form>
  )
}

export default function Workspace(props: Props) {
  const { id, status, busy, write, manage, middle, resize, view, setView, historyScope, setHistoryScope, historyReveal, tagRemotes, prompt, notify, commitLint } =
    props
  const t = useTx()
  const tp = useTxPrimary()
  const history = view === 'history'
  const ui = useContext(Ui)!
  /** The history puts its detail under the list, unless the preference says beside it. */
  const stacked = ui.prefs.historyLayout === 'bottom'
  // Line counts per list; they refresh with the status and keep the last values while a new read runs.
  // Lists with no changes are not counted, and nothing is counted past MANY, to keep big repos responsive.
  const countable = status.changes.length <= MANY
  const lineStats = useRead(id, status, {
    op: 'lineStats',
    work: countable && status.changes.some((c) => !c.conflict && c.y !== '.'),
    index: countable && status.changes.some(isStaged),
  })
  const counts = useMemo(() => {
    const byPath = (list: LineCount[] = []) => new Map(list.map((c) => [c.path, c] as const))
    return { work: byPath(lineStats.data?.work), index: byPath(lineStats.data?.index) }
  }, [lineStats.data])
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
      a === '-' || Array.isArray(a) ? [a] : a.disabled ? [] : [a.danger ? [a.label, a.run, 'danger'] : [a.label, a.run]],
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
          notify({ message: '复制失败 {error}', vars: { error: String(error) }, tone: 'error' })
        }
      },
    }
  }
  function committed(hash: string | undefined, subject: string, amended: boolean) {
    notify({
      message: amended ? '已修改提交 {hash} {subject}' : '已提交 {hash} {subject}',
      vars: { hash: hash ?? '', subject },
      action:
        !amended && hash
          ? [
              '撤销',
              () => {
                const head = latest.current.head
                if (head?.startsWith(hash)) void write({ op: 'undoCommit', hash: head })
                else notify({ message: '最新提交已变化，无法撤销', tone: 'error' })
              },
            ]
          : undefined,
    })
  }
  const [split, setSplit] = useState<number>()
  /** The commit the overview led to, until something else asks for one. */
  const [revealed, setRevealed] = useState<{ hash: string }>()
  useEffect(() => setRevealed(undefined), [historyReveal])
  /**
   * A list and its detail with a divider to drag between them: side by side, or for the history with the detail under
   * the list. `full` gives the detail the whole view; the list stays mounted, so its place and selection are kept.
   */
  const layout: Layout = (list, detail, { of = 'history', full = false } = {}) => {
    const vertical = of === 'history' && stacked
    const clamp = (value: number) =>
      Math.max(240, Math.min(900, (root.current?.clientWidth ?? 1200) - 210, Math.round(value)))
    const part = split ?? ui.prefs.historySplit
    const clampPart = (value: number) => Math.max(15, Math.min(85, Math.round(value)))
    return (
      <div className="ws-panes" data-stacked={vertical || undefined} data-full={full || undefined}>
        <div
          className="ws-pane"
          data-closed={(!vertical && !width) || undefined}
          style={vertical ? { height: part + '%' } : { width }}
        >
          <div className="ws-body" hidden={!vertical && !width}>
            {list}
          </div>
        </div>
        <div
          role="separator"
          aria-label={vertical ? t('列表高度') : t('列表宽度')}
          aria-orientation={vertical ? 'horizontal' : 'vertical'}
          aria-valuenow={vertical ? part : width}
          aria-valuemin={vertical ? 15 : 0}
          aria-valuemax={vertical ? 85 : 900}
          tabIndex={0}
          className="ws-resizer"
          onKeyDown={(e) => {
            const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
            if (vertical) {
              if (!by || !/Up|Down/.test(e.key)) return
              e.preventDefault()
              e.stopPropagation()
              return ui.save({ historySplit: clampPart(part + by * 5) })
            }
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
            const pane = e.currentTarget.previousElementSibling!.getBoundingClientRect()
            paneDragOrigin.current = vertical ? e.clientY - pane.height : e.clientX - pane.width
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            if (vertical) {
              const whole = e.currentTarget.parentElement!.clientHeight || 1
              return setSplit(clampPart(((e.clientY - paneDragOrigin.current) / whole) * 100))
            }
            const next = e.clientX - paneDragOrigin.current
            setDrag(next < 100 ? 0 : clamp(next))
          }}
          onPointerUp={() => {
            if (drag !== undefined) resize(drag)
            if (split !== undefined) ui.save({ historySplit: split })
            setDrag(undefined)
            setSplit(undefined)
          }}
          onPointerCancel={() => {
            setDrag(undefined)
            setSplit(undefined)
          }}
        />
        <div className="ws-detail" data-view={of === 'history' ? 'history' : undefined}>
          {detail}
        </div>
      </div>
    )
  }
  /** A click in the overview: its commits in the history. */
  const showCommits = ({ filters, branch, hash }: InsightTarget) => {
    // The filters the history was left with could hide what was clicked. One not opened yet starts from the saved ones.
    writeStored('history:' + id, filters ?? blank)
    setHistoryFilters({ filters: filters ?? blank })
    setView('history')
    setHistoryScope?.(branch ? [branch] : undefined)
    if (hash) setRevealed({ hash })
  }
  const sideBySide = view === 'changes' || (history && !stacked)
  const tabs = (
    <div className="ws-bar ws-tabs">
      <Segmented
        label={t('视图')}
        value={view}
        onChange={setView}
        options={[
          [
            'changes',
            <>
              <T>工作区</T>
              {!!status.changes.length && <span className="badge">{status.changes.length}</span>}
            </>,
            t('工作区 ({keys})', { keys: keyLabel('changes') }),
          ],
          ['history', <T>历史</T>, t('历史 ({keys})', { keys: keyLabel('history') })],
          ['insights', <T>概况</T>, t('概况 ({keys})', { keys: keyLabel('insights') })],
        ]}
      />
      <span className="spacer" />
      {history && (
        <button
          className="ws-tool"
          title={stacked ? t('把提交详情放到右侧') : t('把提交详情放到下方')}
          aria-label={stacked ? t('把提交详情放到右侧') : t('把提交详情放到下方')}
          onClick={() => ui.save({ historyLayout: stacked ? 'right' : 'bottom' })}
        >
          {stacked ? <PanelRight /> : <PanelBottom />}
        </button>
      )}
      {sideBySide && (
        <button
          className="ws-tool"
          title={width ? t('折叠列表') : t('展开列表')}
          aria-label={width ? t('折叠列表') : t('展开列表')}
          onClick={() => resize(width ? 0 : 360)}
        >
          {width ? <PanelLeftClose /> : <PanelLeftOpen />}
        </button>
      )}
    </div>
  )
  const [filter, setFilter] = useState('')
  const [tree, setTree] = usePersisted('ws-tree', false)
  const [marks, setMarks] = useState<Marks>({ group: '', paths: [] })
  /** A panel the history opens when it is shown next (each new object asks again). */
  const [historyPanel, setHistoryPanel] = useState<{ panel: HistoryPanel }>()
  /** Filters the history takes over when it is shown next (each new object asks again). */
  const [historyFilters, setHistoryFilters] = useState<{ filters: Filters }>()
  // The filter only applies while its field is there to clear it.
  const filterable = status.changes.length > 6
  const needle = filterable ? filter.trim().toLowerCase() : ''
  const visible = (c: Change) => !needle || c.path.toLowerCase().includes(needle)
  const conflicts = status.changes.filter((c) => c.conflict)
  const staged = status.changes.filter(isStaged)
  const work = status.changes.filter((c) => !c.conflict && c.y !== '.')
  const current =
    selected && (selected.index ? staged : [...conflicts, ...work]).find((c) => c.path === selected.path)
  // [ and ] step through the changed files in list order.
  const order = [
    ...[...conflicts, ...work].map((c) => ({ path: c.path, index: false })),
    ...staged.map((c) => ({ path: c.path, index: true })),
  ]
  // The selection follows its file: staging moves it to the other group, and when the file is gone
  // (committed, discarded) the neighbour in the old list takes over instead of an empty pane.
  const orderKey = order.map((o) => (o.index ? 'i:' : 'w:') + o.path).join('\0')
  const [seen, setSeen] = useState({ key: orderKey, order })
  if (seen.key !== orderKey) {
    setSeen({ key: orderKey, order })
    if (selected && !current) {
      const moved = order.find((o) => o.path === selected.path)
      if (moved) select(moved)
      else {
        const at = seen.order.findIndex((o) => o.path === selected.path && o.index === selected.index)
        select(at >= 0 ? order[Math.min(at, order.length - 1)] : undefined)
      }
    }
    if (marks.paths.length) setMarks({ group: marks.group, paths: marks.paths.filter((m) => order.some((o) => o.path === m)) })
  }
  const scrollTo = useRef(false)
  const step = useRef<(by: number) => void>(undefined)
  step.current = (by) => {
    if (view !== 'changes' || !order.length) return
    const i = order.findIndex((o) => o.path === selected?.path && o.index === selected.index)
    const next = order[i < 0 ? (by > 0 ? 0 : order.length - 1) : (i + by + order.length) % order.length]
    scrollTo.current = true
    select(next)
  }
  useLayoutEffect(() => {
    if (!scrollTo.current) return
    scrollTo.current = false
    root.current?.querySelector('.ws-change[data-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step: by } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind === 'file') step.current?.(by)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  }, [])
  const group = (title: string, all: Change[], index = false, conflict = false) => {
    const items = all.filter(visible)
    return (
      <ChangeGroup
        hasConflict={!!conflicts.length}
        {...{ title, items, index, conflict, busy, write, manage, id, copy, context, tree }}
        sides={status.sides}
        stash={(files) => stashPrompt(prompt, write, false, files)}
        recover={() => {
          setView('history')
          askRecovery('trash')
        }}
        inspect={(panel) => {
          setHistoryPanel({ panel })
          setView('history')
        }}
        counts={index ? counts.index : counts.work}
        selected={selected?.index === index ? selected.path : ''}
        select={(path) => select({ path, index })}
        marks={marks.group === title ? marks.paths : []}
        mark={(paths) => setMarks({ group: title, paths })}
      />
    )
  }
  const operation = operations[status.operation]
  /** The checked-out branch; its tip is the last commit. */
  const tip = status.branches.find((b) => !b.remote && b.name === status.branch)
  const changesView = () =>
    layout(
      <>
        <div className="ws-scroll" data-flip-root ref={flipRoot}>
          <Onboarding status={status} staged={staged.length} />
          {status.changes.length > MANY && (
            <div className="ws-banner" role="status">
              <TriangleAlert aria-hidden="true" />
              <span>
                <T vars={{ count: status.changes.length }}>
                  {'改动文件多达 {count} 个：为保持流畅，批量暂存和丢弃已停用，列表分页显示。请检查 .gitignore 是否漏掉了生成目录。'}
                </T>
              </span>
            </div>
          )}
          {(operation || !!conflicts.length) && (
            <div className="ws-conflict" role="alert">
              <TriangleAlert aria-hidden="true" />
              <div>
                <strong>{operation ? <T vars={{ op: operation }}>{'正在{op}'}</T> : <T>存在冲突</T>}</strong>
                <small>
                  {conflicts.length ? (
                    <T vars={{ count: conflicts.length }}>
                      {'还有 {count} 个文件存在冲突。选择文件逐处解决，或右键整个采用一方。'}
                    </T>
                  ) : (
                    <T vars={{ op: operation ?? '' }}>{'冲突已全部解决，点“继续{op}”完成。'}</T>
                  )}
                </small>
              </div>
              {operation && !conflicts.length && (
                <button disabled={busy} onClick={() => void write({ op: 'continue' })}>
                  <Check />
                  <T vars={{ op: operation }}>{'继续{op}'}</T>
                </button>
              )}
              {operation && (
                <button className="secondary" disabled={busy} onClick={() => void write({ op: 'abort' })}>
                  <X />
                  <T vars={{ op: operation }}>{'中止{op}'}</T>
                </button>
              )}
            </div>
          )}
          {filterable && (
            <div className="ws-filterbar">
              <Search aria-hidden="true" />
              <input
                type="search"
                aria-label={t('筛选改动文件')}
                placeholder={tp('筛选改动文件')}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <button
                className="ws-tool"
                aria-pressed={tree}
                title={tree ? t('切换为平铺列表') : t('按文件夹分组')}
                aria-label={tree ? t('切换为平铺列表') : t('按文件夹分组')}
                onClick={() => setTree(!tree)}
              >
                {tree ? <Rows3 /> : <ListTree />}
              </button>
            </div>
          )}
          {!!conflicts.length && group('冲突', conflicts, false, true)}
          {/* Both lists stay when the tree is clean, so nothing jumps when the first change comes in. */}
          {group('未暂存', work)}
          {group('已暂存', staged, true)}
          {!!needle && ![...conflicts, ...work, ...staged].some(visible) && (
            <div className="ws-empty">
              <FileX aria-hidden="true" />
              <strong>
                <T>没有匹配的文件</T>
              </strong>
            </div>
          )}
        </div>
      </>,
      <>
      {current?.conflict ? (
        <ConflictView
          key={id + current.path}
          {...{ id, status, busy, write }}
          path={current.path}
          menu={context}
          done={() => {
            const at = conflicts.findIndex((c) => c.path === current.path)
            const next = conflicts[at + 1] ?? conflicts[at - 1]
            if (next) select({ path: next.path, index: false })
          }}
        />
      ) : current ? (
        <WorkspaceDiff
          id={id}
          status={status}
          path={current.path}
          oldPath={selected.index ? current.oldPath : undefined}
          side={selected.index ? 'index' : 'work'}
          menu={context}
          write={write}
          busy={busy}
        />
      ) : (
        <div className="ws-empty">
          {status.changes.length ? (
            <>
              <FileDiff aria-hidden="true" />
              <strong>
                <T>选择文件查看差异</T>
              </strong>
              <span>
                <T>单击查看差异，双击暂存或取消暂存。</T>
              </span>
              <span className="ws-file-keys">
                <kbd>{keyLabel('prevFile')}</kbd>
                <kbd>{keyLabel('nextFile')}</kbd>
                <T>切换文件</T>
              </span>
            </>
          ) : (
            <>
              <CircleCheck aria-hidden="true" className="ok" />
              <strong>
                <T>工作区干净</T>
              </strong>
              {!!status.stashes.length && (
                <span>
                  <T vars={{ count: status.stashes.length }}>{'没有待提交的更改，另有 {count} 条储藏可在侧栏恢复。'}</T>
                </span>
              )}
              {tip?.subject && (
                <button className="ws-last" title={t('查看历史')} onClick={() => setView('history')}>
                  <GitCommitHorizontal aria-hidden="true" />
                  <span className="ws-clip">{tip.subject}</span>
                  <small>
                    <Ago date={tip.date} />
                  </small>
                </button>
              )}
              <span className="ws-file-keys">
                <span className="ws-key">
                  <kbd>{keyLabel('refresh')}</kbd>
                  <T>刷新</T>
                </span>
                <span className="ws-key">
                  <kbd>{keyLabel('history')}</kbd>
                  <T>查看历史</T>
                </span>
              </span>
            </>
          )}
        </div>
      )}
        <CommitForm
          commitLint={commitLint}
          prompt={prompt}
          id={id}
          status={status}
          count={staged.length}
          conflict={!!conflicts.length}
          busy={busy}
          write={write}
          committed={committed}
        />
      </>,
      { of: 'changes' },
    )
  const historyView = () => (
    <HistoryView
      {...{ id, status, layout, context, copy, write, prompt, tagRemotes }}
      worktree={(from) => worktreePrompt(prompt, write, (path) => manage({ op: 'openWorktree', id, path }), status, '', '', from)}
      scope={historyScope}
      setScope={setHistoryScope}
      request={historyPanel}
      refilter={historyFilters}
      openChanges={() => setView('changes')}
      reveal={revealed ?? historyReveal}
    />
  )
  return (
    <div className="ws-root" ref={root}>
      {tabs}
      <Stage
        show={view}
        layers={[
          { name: 'changes', keep: true, render: changesView },
          { name: 'history', keep: true, render: historyView },
          { name: 'insights', keep: true, render: () => <Insights id={id} status={status} open={showCommits} /> },
        ]}
      />
      {menu &&
        menu.status === status &&
        menu.busy === busy &&
        createPortal(<Menu popup={menu} close={close} />, document.body)}
    </div>
  )
}
