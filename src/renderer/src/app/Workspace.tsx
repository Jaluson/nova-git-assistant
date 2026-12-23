import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CircleCheck,
  Copy,
  FileDiff,
  FileX,
  GitCommitHorizontal,
  ListTree,
  PanelBottom,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Rows3,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import type { Change, LineCount, Status } from '@shared/ipc'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { isStaged } from '@/lib/format'
import { usePersisted, writeStored } from '@/lib/persist'
import { keyLabel } from '@/lib/shortcuts'
import { flipRoot } from '@/motion/flip'
import { Stage } from '@/motion/Stage'
import type { Form } from '@/ui/Dialog'
import type { Notice } from '@/ui/Toast'
import { Menu, menuAt, type Option, type Popup } from '@/ui/Menu'
import { Segmented } from '@/ui/Segmented'
import { Ago } from '@/ui/Ago'
import type { Action, Context, HistoryPanel, Layout, Manage, View, Write } from '@/git/context'
import type { TagRemotes } from '@/git/useTagRemotes'
import { Ui } from '@/git/services'
import { useRead } from '@/git/useRead'
import { blank, type Filters } from '@/git/filters'
import { stashPrompt } from '@/git/prompts/stash'
import { worktreePrompt } from '@/git/prompts/worktree'
import { ChangeGroup, CommitForm, MANY, type Marks } from '@/features/workspace'
import { Insights, type InsightTarget } from '@/features/insights'
import { askRecovery, HistoryView } from '@/features/history'
import { Onboarding } from '@/features/onboarding'
import { ConflictView } from '@/features/conflict'
import { WorkspaceDiff } from '@/features/diff'

type Props = {
  id: string
  status: Status
  busy: boolean
  /** Conventional-commit hints in the commit form (the commitLint preference). */
  commitLint?: boolean
  write: Write
  manage: Manage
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
const operations: Record<string, string> = { merge: '合并', 'cherry-pick': '拣选', revert: '还原', rebase: '变基' }

export function Workspace(props: Props) {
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
