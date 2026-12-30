import { type CSSProperties, type DragEvent, useContext, useMemo, useRef, useState } from 'react'
import { IconChevronDown, IconMinus, IconMore, IconPlus, IconUndo } from '@/icons'
import type { Change, LineCount, Status } from '@shared/ipc'
import { sideName } from '@shared/sides'
import { ignoreRule } from '@shared/ignoreRule'
import { T, useTx } from '@/lib/i18n'
import { usePersisted } from '@/lib/persist'
import { splitPath } from '@/lib/format'
import { dragCard } from '@/motion/dragCard'
import { arriveFrom, useFlipAcross } from '@/motion/flip'
import { useFoldList } from '@/motion/morph'
import { lbl } from '@/ui/label'
import type { Option } from '@/ui/Menu'
import { MiddleText } from '@/ui/MiddleText'
import { MoreRows } from '@/ui/MoreRows'
import { tip } from '@/ui/Tooltip'
import type { Action, Context, HistoryPanel, Manage, Write } from '@/git/context'
import { Ui } from '@/git/services'
import { PathLabel } from '@/git/PathLabel'
import { Stat } from '@/git/Stat'
import { ActionButton } from '@/git/ActionButton'
import { byFolder } from './changeList'
import { Rolling } from '@/ui/Rolling'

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
export const MANY = 5000
const PAGE = 400

export type Marks = { group: string; paths: string[] }
type Drag = 'work' | 'index'
const dragType = (from: Drag) => 'application/x-nova-' + from

export function ChangeGroup({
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
  dragging,
}: {
  sides: Status['sides']
  /** Asks for a message, then stashes only these files. */
  stash: (files: string[]) => void
  /** Files of this list are being dragged, or no longer. */
  dragging: (on: boolean) => void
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
  busy: boolean
  write: Write
  manage: Manage
}) {
  const t = useTx()
  const ui = useContext(Ui)!
  const [fold, setFold] = usePersisted('ws-fold:' + title, false)
  const [limit, setLimit] = useState(PAGE)
  const [over, setOver] = useState(false)
  const anchor = useRef('')
  // Rows that stage, unstage or get discarded slide to their new place instead of jumping.
  const group = useRef<HTMLDivElement>(null)
  // Before useFlipAcross: it has the places forgotten before they are looked at.
  const list = useRef<HTMLDivElement>(null)
  const { drawn, moving } = useFoldList(list, !fold)
  useFlipAcross(group)
  const dropFrom: Drag = index ? 'work' : 'index'
  const markedPaths = useMemo(() => new Set(marks), [marks])
  const markedRows = useMemo(() => markedPaths.size ? items.filter((c) => markedPaths.has(c.path)) : [], [items, markedPaths])
  /** The rows an action applies to: the marked rows when the clicked one is among them, else just it. */
  const targets = (c: Change) => (markedPaths.has(c.path) ? markedRows : [c])
  const actions = (changes: Change[], scope?: 'all' | 'marked'): Action[] => {
    const files = changes.map((c) => c.path)
    const disabled = busy || !files.length || files.length > MANY || (index && hasConflict)
    const all = scope === 'all'
    const selection = scope === 'marked' || (!all && changes.length > 1)
    const list: Action[] = [
      {
        label: conflict
          ? all
            ? '全部标记为已解决'
            : selection
              ? '所选标记为已解决'
              : '标记为已解决'
          : index
            ? all
              ? '全部取消暂存'
              : selection
                ? '所选取消暂存'
                : '取消暂存'
            : all
              ? '全部暂存'
              : selection
                ? '所选暂存'
                : '暂存',
        icon: index ? <IconMinus /> : <IconPlus />,
        disabled,
        run: () => void write({ op: index ? 'unstage' : 'stage', files }),
      },
    ]
    const tracked = changes.filter((c) => c.y !== '?' && !c.conflict).map((c) => c.path)
    if (!index && tracked.length)
      list.push({
        label: all
          ? lbl('丢弃全部已跟踪更改（{count}）', { count: tracked.length })
          : selection
            ? lbl('丢弃所选（{count}）', { count: tracked.length })
            : '丢弃更改',
        icon: <IconUndo />,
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
    const from = e.shiftKey && anchor.current ? items.findIndex((i) => i.path === anchor.current) : -1
    if (e.ctrlKey || e.metaKey) {
      mark(markedPaths.has(c.path) ? marks.filter((p) => p !== c.path) : [...marks, c.path])
      anchor.current = c.path
    } else if (from >= 0) {
      const to = items.indexOf(c)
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
    dragCard(e.dataTransfer, splitPath(files[0]!)[1], files.length > 1 ? t('{count} 个文件', { count: files.length }) : undefined)
    // Not in this event: a change of the page at once would end the drag in Chromium.
    setTimeout(() => dragging(true))
  }
  const accepts = (e: DragEvent) => !conflict && !busy && e.dataTransfer.types.includes(dragType(dropFrom))
  const row = (c: Change) => {
    const code = c.conflict ? 'U' : index ? c.x : c.y
    const buttons = actions([c])
    const marked = markedPaths.has(c.path)
    const count = c.conflict ? undefined : counts.get(c.path)
    const where = (c.oldPath && index ? `${c.oldPath} → ` : '') + c.path
    return (
      <div
        className="ws-row ws-change"
        key={c.path}
        data-flip={c.path}
        data-current={!fold && !moving && selected === c.path}
        data-marked={marked || undefined}
        data-counted={!!count || undefined}
        style={{ '--acts': buttons.length } as CSSProperties}
        draggable={!conflict}
        onDragStart={(e) => dragStart(e, c)}
        onDragEnd={() => dragging(false)}
      >
        <button
          className="ws-main"
          {...tip([
            `${t(labels[code] || code)} · ${where}`,
            t('单击查看差异 · 双击{action} · Ctrl/Shift 多选 · 空格暂存或取消 · 可拖到另一组', {
              action: index ? '取消暂存' : '暂存',
            }),
          ].join('\n'))}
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
          {count && <Stat added={count.added} removed={count.removed} />}
        </button>
        <span className="ws-acts">
          {buttons.map((a) => (
            <ActionButton key={JSON.stringify(a.label)} action={a} />
          ))}
        </span>
      </div>
    )
  }
  const shown = useMemo(() => items.slice(0, limit), [items, limit])
  // The heading acts on the marked rows, or on all of them: the first action has a button, the rest are in its menu.
  const heading = markedRows.length ? actions(markedRows, 'marked') : actions(items, 'all')
  const [first, ...others] = heading
  const found: Option[] = index || conflict ? [] : [['找回丢弃的更改…', recover]]
  const rest = [...others, ...found]
  const folders = useMemo(() => tree ? [...byFolder(shown)] : undefined, [tree, shown])
  return (
    <div
      className="ws-group"
      data-node
      data-tip-side="right"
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
          if (Array.isArray(files) && files.every((f) => typeof f === 'string') && files.length) {
            arriveFrom({ x: e.clientX, y: e.clientY, keys: files })
            void write({ op: index ? 'stage' : 'unstage', files }).then((out) => out === null && arriveFrom())
          }
        } catch {
          // Not something this app dragged.
        }
      }}
    >
      <div className="ws-row ws-groupbar" data-flip={title + '\n'}>
        <button
          className="ws-main"
          data-head
          data-fold
          aria-expanded={!fold}
          onClick={() => setFold(!fold)}
          onContextMenu={(e) => context(e, [...heading, ...(found.length ? (['-', ...found] as Option[]) : [])])}
        >
          <IconChevronDown aria-hidden="true" />
          <T>{title}</T>
          <span className="badge">
            <Rolling value={items.length} />
          </span>
        </button>
        {items.length > 0 && <ActionButton action={first!} />}
        {!!rest.length && (
          <button type="button" aria-haspopup="menu" {...tip(t('更多操作'))} aria-label={t('{name}：更多操作', { name: t(title) })} onClick={(e) => context(e, rest, t(title))}>
            <IconMore />
          </button>
        )}
      </div>
      {drawn && (
        <div data-list ref={list}>
          {folders
            ? folders.map(([dir, rows]) => (
                <div key={dir} className="ws-dirgroup">
                  <div className="ws-dirhead" data-flip={title + '\n' + dir} {...tip(dir || t('仓库根目录'))}>
                    {dir ? <MiddleText text={dir} /> : <T>（根目录）</T>}
                    <span className="badge">{rows.length}</span>
                  </div>
                  {rows.map(row)}
                </div>
              ))
            : shown.map(row)}
          {items.length > limit && (
            <MoreRows within="[data-list]" row=".ws-main" at={limit} expand={() => setLimit(limit + PAGE)}>
              <T vars={{ count: items.length - limit }}>{'显示更多（还有 {count} 个）'}</T>
            </MoreRows>
          )}
        </div>
      )}
    </div>
  )
}
