import { type CSSProperties, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconCheck, IconCommit, IconCopy, Glyph, IconSearch, IconWarn } from '@/icons'
import { createPortal } from 'react-dom'
import type { Change, LineCount, Status } from '@shared/ipc'
import { operations } from '@/features/sidebar'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { isStaged } from '@/lib/format'
import { usePersisted, writeStored } from '@/lib/persist'
import { keyLabel } from '@/lib/shortcuts'
import { useLastOpen } from '@/lib/useLastOpen'
import { scrollEdges } from '@/motion/edges'
import { flipRoot } from '@/motion/flip'
import { elastic, magnet, springBack, thrownShut, tracker } from '@/motion/gesture'
import { useFoldPanes, useMorph, useMorphLayout } from '@/motion/morph'
import { Stage } from '@/motion/Stage'
import type { Form } from '@/ui/Dialog'
import type { Notice } from '@/ui/Toast'
import { blankMenu, grouped, Menu, menuAt, menuFrom, type Option, type Options, type Popup } from '@/ui/Menu'
import { ClearButton, EmptyState } from '@/ui/EmptyState'
import { Glass } from '@/ui/Glass'
import { Glide } from '@/ui/Glide'
import { Ago } from '@/ui/Ago'
import { tip as hint } from '@/ui/Tooltip'
import type { Context, CopyingAction, HistoryPanel, Layout, Manage, View, Write } from '@/git/context'
import type { TagRemotes } from '@/git/useTagRemotes'
import { Ui } from '@/git/services'
import { useRead } from '@/git/useRead'
import { blank, type Filters } from '@/git/filters'
import { stashPrompt } from '@/git/prompts/stash'
import { worktreePrompt } from '@/git/prompts/worktree'
import { ChangeGroup, changeList, CommitForm, MANY, type Marks } from '@/features/workspace'
import { Insights, type InsightTarget } from '@/features/insights'
import { askRecovery, HistoryView } from '@/features/history'
import { copyText } from './copyText'
import { Onboarding } from '@/features/onboarding'
import { ConflictView } from '@/features/conflict'
import { WorkspaceDiff } from '@/features/diff'
import { CleanArt, NoFileArt, NoResultsArt, ResolvedArt } from '@/art'

type Props = {
  id: string
  status: Status
  busy: boolean
  /** Conventional-commit hints in the commit form (the commitLint preference). */
  commitLint?: boolean
  /** Opens the AI settings, when a message was asked for with no provider set up. */
  setUpAi: () => void
  write: Write
  manage: Manage
  /** Reads the repository again, as the toolbar's button does. */
  refresh: () => void
  middle: number
  resize: (width: number) => void
  view: View
  setView: (view: View) => void
  /** Branches the history is limited to; cleared with setHistoryScope(undefined). */
  historyScope?: string[]
  setHistoryScope?: (names?: string[]) => void
  /** A commit the history selects when it receives (or already shows) this object. */
  historyReveal?: { hash: string }
  /** Every repository there is, for the history to search across. */
  repos: { id: string; name: string }[]
  /** Opens another repository's history at one of its commits. */
  openCommit: (repo: string, hash: string) => void
  /** A conflicted file to select, when it receives this object. */
  changeReveal?: { path: string }
  /** What the remotes were last found to have of the tags (the sidebar and the history share one answer). */
  tagRemotes: TagRemotes
  prompt: (f: Form) => void
  notify: (n: Notice) => void
  problem: (e: unknown) => void
}
type ActiveMenu = Popup & { status: Status; busy: boolean }

export function Workspace(props: Props) {
  const { id, status, busy, write, manage, refresh, middle, resize, view, setView, historyScope, setHistoryScope, historyReveal, repos, openCommit, changeReveal, tagRemotes, prompt, notify, commitLint, setUpAi } =
    props
  const t = useTx()
  const tp = useTxPrimary()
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
  /** Files are being dragged: a list without files shows as well then, to drop them on. */
  const [dragging, setDragging] = useState(false)
  const [menu, show] = useState<ActiveMenu>()
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef(status)
  latest.current = status
  const paneDragOrigin = useRef(0)
  /** Where the hand is along the drag, whatever size that gives, and how fast it moves. */
  const paneHand = useRef(0)
  const [panePointer] = useState(tracker)
  const [drag, setDrag] = useState<number>()
  const width = drag ?? middle
  const morph = useMorph()
  // Panes moved by a preference (the history's detail under or beside) go there.
  useMorphLayout(root, '.ws-pane, .ws-detail', String(stacked))
  // The list folds away and comes back, whether by the toolbar, the divider's keys or a drag to the edge.
  useFoldPanes(root, '.ws-pane', !width)
  /** The width a folded list keeps its content at, so nothing in it is laid out anew or loses its scroll place. */
  const openWidth = useLastOpen(width, 360)
  const close = useCallback(() => show(undefined), [])
  const context: Context = (e, actions, title) => {
    const items = actions.flatMap((a): Option[] =>
      a === '-' || Array.isArray(a) ? [a] : a.disabled ? [] : [a.danger ? [a.label, a.run, 'danger'] : [a.label, a.run]],
    )
    const popup = title ? menuFrom(e, items, title) : menuAt(e, items)
    if (popup.items.length) {
      e.currentTarget.focus()
      show({ ...popup, status, busy })
    }
  }
  /** A right click on blank space in a view; `items` are what concerns that view as a whole. */
  const onBlank = (items: () => Options) => blankMenu((popup) => show({ ...popup, status, busy }), items)
  function copy(text: string, label: string): CopyingAction {
    return {
      label,
      icon: <IconCopy />,
      run: () => copyText(text, notify),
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
  const layout: Layout = (list, detail, { of = 'history', full = false, bare = false, alone = false } = {}) => {
    const vertical = of === 'history' && stacked
    const clamp = (value: number) =>
      Math.max(240, Math.min(900, (root.current?.clientWidth ?? 1200) - 210, Math.round(value)))
    const part = split ?? ui.prefs.historySplit
    const clampPart = (value: number) => Math.max(15, Math.min(85, Math.round(value)))
    return (
      <div className="ws-panes" data-stacked={vertical || undefined} data-full={full || undefined} data-alone={alone || undefined}>
        <div
          className="ws-pane"
          data-closed={(!vertical && !width) || undefined}
          data-glass="thick"
          style={alone ? undefined : vertical ? { height: part + '%' } : ({ width, '--ws-open': openWidth + 'px' } as CSSProperties)}
        >
          <Glass />
          <div className="ws-body">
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
            paneHand.current = vertical ? pane.height : pane.width
            panePointer.start(e)
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            if (vertical) {
              const whole = e.currentTarget.parentElement!.clientHeight || 1
              return setSplit(clampPart(((e.clientY - paneDragOrigin.current) / whole) * 100))
            }
            const next = e.clientX - paneDragOrigin.current
            panePointer.add(e)
            paneHand.current = next
            // The usual width draws it in; past the widest and the narrowest it gives way only a little.
            setDrag(next < 100 ? 0 : Math.round(elastic(magnet(next, [360]), 240, clamp(Infinity))))
          }}
          onPointerUp={(e) => {
            if (drag !== undefined) {
              // Thrown leftwards while already narrow, the list folds away.
              const thrown = thrownShut(panePointer.velocity(e.timeStamp), paneHand.current, 300)
              const rest = thrown || !drag ? 0 : clamp(drag)
              if (rest) springBack(e.currentTarget.previousElementSibling!, drag, rest)
              resize(rest)
            }
            if (split !== undefined) ui.save({ historySplit: split })
            setDrag(undefined)
            setSplit(undefined)
          }}
          onPointerCancel={() => {
            setDrag(undefined)
            setSplit(undefined)
          }}
        />
        <div className="ws-detail" data-view={of === 'history' ? 'history' : undefined} data-glass={of === 'history' && !bare ? 'thick' : undefined}>
          {of === 'history' && !bare && <Glass />}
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
  const [filter, setFilter] = useState('')
  const [tree, setTree] = usePersisted('ws-tree', false)
  const filterField = useRef<HTMLInputElement>(null)
  const [marks, setMarks] = useState<Marks>({ group: '', paths: [] })
  /** A panel the history opens when it is shown next (each new object asks again). */
  const [historyPanel, setHistoryPanel] = useState<{ panel: HistoryPanel }>()
  /** Filters the history takes over when it is shown next (each new object asks again). */
  const [historyFilters, setHistoryFilters] = useState<{ filters: Filters }>()
  // The filter only applies while its field is there to clear it.
  const filterable = status.changes.length > 6
  if (!filterable && filter) setFilter('')
  const needle = filterable ? filter.trim().toLowerCase() : ''
  const { conflicts, staged, work, shownConflicts, shownWork, shownStaged, order } = useMemo(
    () => changeList(status.changes, needle, tree),
    [status.changes, needle, tree],
  )
  const current =
    selected && (selected.index
      ? shownStaged.find((c) => c.path === selected.path)
      : shownConflicts.find((c) => c.path === selected.path) ?? shownWork.find((c) => c.path === selected.path))
  // The selection follows its file: staging moves it to the other group, and when the file is gone
  // (committed, discarded) the neighbour in the old list takes over instead of an empty pane.
  const [seen, setSeen] = useState({ order, needle, conflicts: conflicts.length })
  /** The last conflict is settled: what comes next is to go on with the merge, not to look at a file. */
  const settled = !!status.operation && !conflicts.length
  if (seen.order !== order) {
    setSeen({ order, needle, conflicts: conflicts.length })
    if (settled && seen.conflicts) {
      setFilter('')
      select(undefined)
    } else if (selected && !current) {
      const moved = order.find((o) => o.path === selected.path)
      if (moved) select(moved)
      else if (needle !== seen.needle) select(order[0])
      else {
        const at = seen.order.findIndex((o) => o.path === selected.path && o.index === selected.index)
        select(at >= 0 ? order[Math.min(at, order.length - 1)] : undefined)
      }
    }
    if (marks.paths.length) {
      const rows = marks.group === '冲突' ? shownConflicts : marks.group === '已暂存' ? shownStaged : shownWork
      const paths = new Set(rows.map((c) => c.path))
      setMarks({ group: marks.group, paths: marks.paths.filter((m) => paths.has(m)) })
    }
  }
  // The first file is open from the start; the focus stays where it is.
  else if (!selected && order.length && (!settled || needle) && view === 'changes') select(order[0])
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
    if (!changeReveal || !status.changes.some((c) => c.conflict && c.path === changeReveal.path)) return
    setFilter('')
    scrollTo.current = true
    select({ path: changeReveal.path, index: false })
  }, [changeReveal])
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step: by } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind === 'file') step.current?.(by)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  }, [])
  useLayoutEffect(() => {
    const stageAll = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id || busy || !shownWork.length || shownWork.length > MANY) return
      void write({ op: 'stage', files: shownWork.map((c) => c.path) })
    }
    addEventListener('nova:stage-all', stageAll)
    return () => removeEventListener('nova:stage-all', stageAll)
  }, [id, busy, shownWork, write])
  const group = (title: string, items: Change[], index = false, conflict = false) => {
    return (
      <ChangeGroup
        hasConflict={!!conflicts.length}
        {...{ title, items, index, conflict, busy, write, manage, id, copy, context, tree }}
        sides={status.sides}
        stash={(files) => stashPrompt(prompt, write, false, files)}
        recover={recover}
        dragging={setDragging}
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
  const recover = () => {
    setView('history')
    askRecovery('trash')
  }
  /** The blank space of the changes view: what can be done with all of the changes at once. */
  const changesItems = (): Options => {
    const stage: Options = []
    // As the headings of the lists do: the files listed, so a filter narrows what is acted on.
    if (!busy && shownWork.length && shownWork.length <= MANY)
      stage.push(['全部暂存', () => void write({ op: 'stage', files: shownWork.map((c) => c.path) })])
    if (!busy && !conflicts.length && shownStaged.length && shownStaged.length <= MANY)
      stage.push(['全部取消暂存', () => void write({ op: 'unstage', files: shownStaged.map((c) => c.path) })])
    const whole: Options = []
    if (!busy && !conflicts.length && status.changes.length)
      whole.push(['储藏全部更改…', () => stashPrompt(prompt, write, true)])
    whole.push(['找回丢弃的更改…', recover])
    return grouped(
      stage,
      whole,
      status.changes.length ? [[tree ? '切换为平铺列表' : '按文件夹分组', () => setTree(!tree)]] : [],
      [['刷新', refresh]],
    )
  }
  const operation = operations[status.operation]
  const clean = !status.changes.length && !status.operation
  /** The checked-out branch; its tip is the last commit. */
  const tip = status.branches.find((b) => !b.remote && b.name === status.branch)
  const cleanPanel = (actions: ReactNode) => (
    <div className="ws-sheet" data-glass="thick" onContextMenu={onBlank(changesItems)}>
      <Glass />
      <div className="ws-clean">
        <Onboarding status={status} staged={0} />
        <div className="ws-empty">
          <CleanArt />
          <strong><T>工作区干净</T></strong>
          {!!status.stashes.length && (
            <span>
              <T vars={{ count: status.stashes.length }}>{'侧栏中有 {count} 条储藏可恢复'}</T>
            </span>
          )}
          {tip?.subject && (
            <button className="ws-last" {...hint(t('查看历史'))} onClick={() => {
              if (status.head) setRevealed({ hash: status.head })
              setView('history')
            }}>
              <IconCommit aria-hidden="true" />
              <span className="ws-clip">{tip.subject}</span>
              <small><Ago date={tip.date} /></small>
            </button>
          )}
          {actions}
        </div>
      </div>
    </div>
  )
  const changesView = () =>
    layout(
      <>
        <div className="ws-scroll" ref={scrollEdges} data-edges data-tree onContextMenu={onBlank(changesItems)}>
          {!clean && <Onboarding status={status} staged={staged.length} />}
          {/* The guide folds by itself, so it stays out of what is measured. Copies of rows that leave go into the flip
              root, beside the list: the ground must not take one of them for the chosen row. */}
          <div data-flip-root ref={flipRoot}>
            <Glide className="ws-list" chosen=".ws-change[data-current='true']">
              {status.changes.length > MANY && (
                <div ref={morph} className="ws-banner" role="status">
                  <IconWarn aria-hidden="true" />
                  <span>
                    <T vars={{ count: status.changes.length }}>
                      {'改动文件多达 {count} 个：为保持流畅，批量暂存和丢弃已停用，列表分页显示。请检查 .gitignore 是否漏掉了生成目录。'}
                    </T>
                  </span>
                </div>
              )}
              {filterable && (
                <div ref={morph} className="field-box ws-filterbar">
                  <IconSearch aria-hidden="true" />
                  <input
                    ref={filterField}
                    type="search"
                    aria-label={t('筛选改动文件')}
                    placeholder={tp('筛选改动文件')}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                  <button
                    className="ws-tool"
                    aria-pressed={tree}
                    {...hint(tree ? t('切换为平铺列表') : t('按文件夹分组'))}
                    aria-label={tree ? t('切换为平铺列表') : t('按文件夹分组')}
                    onClick={() => setTree(!tree)}
                  >
                    <Glyph name={tree ? 'rows' : 'listTree'} />
                  </button>
                </div>
              )}
              {!!shownConflicts.length && group('冲突', shownConflicts, false, true)}
              {(!!shownWork.length || dragging) && group('未暂存', shownWork)}
              {(!!shownStaged.length || dragging) && group('已暂存', shownStaged, true)}
            </Glide>
          </div>
        </div>
      </>,
      <>
        {!clean && (
          <div className="ws-sheet" data-glass="thick">
            <Glass />
            {needle && !order.length ? (
              <EmptyState icon={<NoResultsArt />} title={<T>没有匹配的文件</T>} action={<ClearButton field={filterField} clear={() => setFilter('')} />} />
            ) : current?.conflict ? (
              <ConflictView
                key={id + current.path}
                {...{ id, status, busy, write }}
                path={current.path}
                menu={context}
                done={() => {
                  const at = shownConflicts.findIndex((c) => c.path === current.path)
                  const next = shownConflicts[at + 1] ?? shownConflicts[at - 1]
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
                {settled ? (
                  <>
                    <ResolvedArt />
                    <strong>
                      <T>冲突已全部解决</T>
                    </strong>
                    <span>
                      <T vars={{ op: operation ?? '' }}>{'检查左侧的文件，没有问题就点“继续{op}”。'}</T>
                    </span>
                    {operation && (
                      <button className="primary" disabled={busy} onClick={() => void write({ op: 'continue' })}>
                        <IconCheck />
                        <T vars={{ op: operation }}>{'继续{op}'}</T>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <NoFileArt />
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
                )}
              </div>
            )}
          </div>
        )}
        <CommitForm
          cleanPanel={clean ? cleanPanel : undefined}
          hiddenFiles={staged.length ? staged.length - shownStaged.length : work.length - shownWork.length}
          clearFilter={() => setFilter('')}
          commitLint={commitLint}
          setUpAi={setUpAi}
          prompt={prompt}
          id={id}
          status={status}
          conflicts={conflicts.length}
          toConflict={() => {
            setFilter('')
            scrollTo.current = true
            select({ path: conflicts[0].path, index: false })
          }}
          busy={busy}
          write={write}
          committed={committed}
        />
      </>,
      { of: 'changes', full: clean },
    )
  const historyView = () => (
    <HistoryView
      {...{ id, status, layout, context, copy, write, prompt, tagRemotes, onBlank, refresh }}
      worktree={(from) => worktreePrompt(prompt, write, (path) => manage({ op: 'openWorktree', id, path }), status, '', '', from)}
      scope={historyScope}
      setScope={setHistoryScope}
      repos={repos}
      openCommit={openCommit}
      request={historyPanel}
      refilter={historyFilters}
      openChanges={() => setView('changes')}
      reveal={revealed ?? historyReveal}
    />
  )
  return (
    <div className="ws-root" ref={root}>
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
