// The commit list with its graph, day headings, selection, WIP row, pushed boundary and windowing.
import {
  type CSSProperties,
  Fragment,
  type MouseEvent,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { Commit } from '@shared/ipc'
import { dayGroup, fullTime, parseRefs, type Phrase, splitMatches } from '@/lib/format'
import { T, useTx } from '@/lib/i18n'
import { motionKeys, playExits, stagger, useEnterHighlight, useFlipList } from '@/motion/list'
import { useSharedIndicator } from '@/motion/indicator'
import { useFadeAway } from '@/motion/presence'
import { useOnHide } from '@/motion/Stage'
import { Avatar } from '@/ui/Avatar'
import { Ago } from '@/ui/Ago'
import { tip } from '@/ui/Tooltip'
import { Ui } from '@/git/services'
import { RefChips } from '@/git/RefChips'
import { IgnoredTag } from '@/git/IgnoredTag'
import { useIgnored } from '@/git/ignoredMerge'
import type { GraphRow, LayoutItem } from './commitGraph'
import { lane, type Shared, short } from './types'
import { type SelectionApi, useSelection } from './selection'
import { defaultDisplay, type DisplayPrefs } from './displayPrefs'
import { type HistoryKeyId, useHistoryKeys } from './keys'
import { useGraphLayout } from './graphLayout'
import { useCommitDrag } from './drag'
import { blockStarts, visibleRange, WINDOW_MIN } from './historyWindow'
import { GraphCell, GraphFoldCell, GraphGap, rowColor } from './GraphCell'
import { useGraphLife } from './graphLife'
import { commitActions, selectionActions } from './commitActions'
import { HoverCard } from './HoverCard'
import { useReach } from '@/ui/Hover'

/** Identity of a day bucket: its text and values, so two months of the same name stay apart. */
const dayKey = (p: Phrase) => p.text + JSON.stringify(p.vars ?? {})

/** Text with case-insensitive matches of the search wrapped in <mark>. */
function Matched({ text, needle }: { text: string; needle: string }) {
  return splitMatches(text, needle).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

const HEADING_H = 26
const BOUNDARY_H = 22
/** Row heights of the three densities. */
export const ROW_HEIGHT = { compact: 22, standard: 24, comfortable: 30 } as const
/** Between the items of the list; the graph and the windowing count it in, so it is set here rather than in CSS. */
const GAP = 2
/** How long the pointer rests on a row before its card shows. */
const HOVER_MS = 400

const itemKey = (item: LayoutItem, list: Commit[]) => (item.kind === 'commit' ? list[item.index].hash : 'fold:' + item.from)
const firstOf = (item: LayoutItem) => (item.kind === 'commit' ? item.index : item.from)

export type HistoryListProps = {
  list: Commit[]
  selected?: string
  choose: (hash: string) => void
  shared: Shared
  needle: string
  /** A commit to bring into view as soon as it is in `list`; `scrolled` is called once it has been. */
  scrollTo?: { hash: string }
  scrolled: () => void
  /**
   * The selection model, built over the full list (`useSelection(list.map(c => c.hash), focus, choose)`). Without
   * it the list keeps its own, so a click still focuses and Ctrl/Shift still pick, but nobody else sees the picks.
   * Its `click` must call the same function as `choose`, as plain clicks go through it only.
   */
  selection?: SelectionApi
  /** How the history is drawn (dim, fold, density); the defaults when absent. */
  display?: Partial<DisplayPrefs>
  /** Shows the "N uncommitted changes" row while there are changes; clicking it calls this (open the workspace). */
  onOpenWip?: () => void
  /** The list is a search or filter result: no WIP row, as it is not the plain history. */
  filtered?: boolean
  /** Where history shortcuts are heard (the whole history panel); the list itself when absent. */
  keyScope?: RefObject<HTMLElement | null>
  /** Shortcuts the list does not handle itself, with the commits they apply to (the picks, the row, or the focus). */
  onAction?: (id: HistoryKeyId, hashes: string[]) => void
}

export function HistoryList({
  list,
  selected,
  choose,
  shared,
  needle,
  scrollTo,
  scrolled,
  selection,
  display,
  onOpenWip,
  filtered,
  keyScope,
  onAction,
}: HistoryListProps) {
  const t = useTx()
  const ui = useContext(Ui)!
  const shown = { ...defaultDisplay, density: ui.prefs.density === 'compact' ? 'compact' : 'standard', ...display } as DisplayPrefs
  const h = ROW_HEIGHT[shown.density]
  const { status } = shared
  const root = useRef<HTMLDivElement>(null)
  const ignored = useIgnored(shared.id)

  // --- layout and selection ---
  const [unfold, setUnfold] = useState<ReadonlySet<number>>(() => new Set())
  const [opened, setOpened] = useState<{ from: number; to: number }>()
  const layout = useGraphLayout(list, { collapse: shown.collapse }, unfold)
  const { items } = layout
  const hashes = useMemo(() => list.map((c) => c.hash), [list])
  const byHash = useMemo(() => new Map(list.map((c) => [c.hash, c])), [list])
  const own = useSelection(hashes, selected ?? '', choose)
  const sel = selection ?? own
  const picked = useMemo(() => new Set(sel.selection.picked), [sel.selection.picked])
  const drag = useCommitDrag(shared, list)
  const fresh = useEnterHighlight(hashes, filtered ? undefined : shared.id)
  const navKeys = useMemo(() => items.map((item) => itemKey(item, list)), [items, list])
  // React keys that survive a rewrite (hashes do not), so that rows move to their new place instead of being replaced.
  const rowKeys = useMemo(() => {
    const byCommit = motionKeys(list)
    return items.map((item, i) => (item.kind === 'commit' ? 'c:' + byCommit[item.index] : navKeys[i]!))
  }, [items, list, navKeys])

  // A day heading starts each run of items of one day.
  const groups = useMemo(() => items.map((item) => dayGroup(list[firstOf(item)].date)), [items, list])
  // Beside the detail the list is narrow and groups its days; as a table it has a date column instead.
  const table = ui.prefs.historyLayout === 'bottom'
  const heading = useMemo(
    () => groups.map((g, i) => !table && (i === 0 || dayKey(groups[i - 1]) !== dayKey(g))),
    [groups, table],
  )

  // --- WIP row and pushed boundary ---
  const headAt = useMemo(() => list.findIndex((c) => c.hash === status.head), [list, status.head])
  const wip = !!onOpenWip && !filtered && status.changes.length > 0
  const wipH = wip ? h + GAP : 0
  const outgoing = useMemo(() => new Set(status.outgoing), [status.outgoing])
  const incoming = useMemo(() => new Set(status.incoming), [status.incoming])
  // The boundary sits above the first commit of the current branch that is on the upstream: everything from there
  // down is pushed. Without a loaded HEAD or the reach set the branch cannot be told, so none is drawn.
  const boundaryAt = useMemo(() => {
    if (!status.upstream || (!shared.reach && headAt < 0)) return -1
    const pushed = (i: number) => {
      const c = list[i]
      return (shared.reach ? shared.reach.has(c.hash) : i >= headAt) && !outgoing.has(c.hash)
    }
    for (let k = 0; k < items.length; k++) {
      const item = items[k]
      if (item.kind === 'commit' ? pushed(item.index) : Array.from({ length: item.count }, (_, n) => item.from + n).some(pushed)) return k
    }
    return -1
  }, [status.upstream, shared.reach, headAt, items, list, outgoing])

  // --- windowing: only the rows near the viewport exist, the rest is empty space of the same height ---
  const windowed = items.length > WINDOW_MIN
  const starts = useMemo(
    () => blockStarts(heading, h, HEADING_H, { gap: GAP, boundaryAt, boundaryHeight: BOUNDARY_H }),
    [heading, h, boundaryAt],
  )
  const [range, setRange] = useState<[number, number]>([0, 0])
  useLayoutEffect(() => {
    const el = root.current
    const scroller = el?.closest<HTMLElement>('.ws-scroll')
    if (!windowed || !el || !scroller) return
    let frame = 0
    const read = () => {
      frame = 0
      // How far the viewport's top edge is below the first row (the WIP row is above it).
      const top = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top - wipH
      const next = visibleRange(starts, top, top + scroller.clientHeight)
      setRange((prev) => (prev[0] === next[0] && prev[1] === next[1] ? prev : next))
    }
    const soon = () => (frame ||= requestAnimationFrame(read))
    read()
    scroller.addEventListener('scroll', soon, { passive: true })
    const resize = new ResizeObserver(soon)
    resize.observe(scroller)
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', soon)
      resize.disconnect()
    }
  }, [windowed, starts, wipH])
  const [first, end] = windowed ? [Math.min(range[0], items.length), Math.min(Math.max(range[1], 1), items.length)] : [0, items.length]
  const flipKeys = useMemo(() => navKeys.slice(first, end), [navKeys, first, end])
  useFlipList(root, flipKeys)
  // Rows a rewrite removed play their way out once the new list shows (motion.ts expectExits).
  useLayoutEffect(() => {
    if (root.current) playExits(root.current, hashes)
  }, [hashes])
  const indicator = useRef<HTMLDivElement>(null)
  useSharedIndicator(root, indicator, '.ws-commit[aria-pressed="true"]')
  useGraphLife(root)

  // --- moving to a row (keyboard, scrollTo) ---
  const pending = useRef<string>(undefined)
  const rowEl = (key: string) => root.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(key)}"]`)
  /** Scrolls so the item at `at` is centered even though its row may not be rendered yet. */
  const scrollToItem = useCallback(
    (at: number) => {
      const el = root.current
      const scroller = el?.closest<HTMLElement>('.ws-scroll')
      if (!el || !scroller) return
      const listTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      const rowTop = starts[at] + (heading[at] ? HEADING_H + GAP : 0) + (at === boundaryAt ? BOUNDARY_H + GAP : 0)
      scroller.scrollTop = listTop + wipH + rowTop - (scroller.clientHeight - h) / 2
    },
    [starts, heading, boundaryAt, wipH, h],
  )
  const go = (key: string) => {
    pending.current = undefined
    const el = rowEl(key)
    if (el) return el.focus()
    const at = navKeys.indexOf(key)
    if (at < 0) return
    // Not rendered: scroll to its known place, and focus it once the window has followed.
    pending.current = key
    scrollToItem(at)
  }
  useLayoutEffect(() => {
    if (!pending.current) return
    const el = rowEl(pending.current)
    if (!el) return
    pending.current = undefined
    el.focus()
  })
  useEffect(() => {
    if (!scrollTo) return
    const at = list.findIndex((c) => c.hash === scrollTo.hash)
    if (at < 0) return
    const item = items.findIndex((it) => (it.kind === 'commit' ? it.index === at : false))
    if (item < 0) {
      // The commit is inside a fold: open it, and the next run of this effect finds the row.
      const fold = items.find((it) => it.kind === 'fold' && at >= it.from && at <= it.to)
      if (fold?.kind === 'fold') setUnfold((prev) => new Set(prev).add(fold.from))
      return
    }
    const el = root.current
    const scroller = el?.closest<HTMLElement>('.ws-scroll')
    if (windowed && el && scroller) scrollToItem(item)
    else el?.querySelector('.ws-commit[aria-pressed="true"]')?.scrollIntoView({ block: 'center' })
    scrolled()
  }, [scrollTo, list, items, windowed, scrollToItem, scrolled])

  const expand = (item: Extract<LayoutItem, { kind: 'fold' }>) => {
    setUnfold((prev) => new Set(prev).add(item.from))
    setOpened({ from: item.from, to: item.to })
    pending.current = list[item.from].hash
  }
  useEffect(() => {
    if (!opened) return
    const timer = setTimeout(() => setOpened(undefined), 700)
    return () => clearTimeout(timer)
  }, [opened])

  // --- shortcuts ---
  const targets = (key: string | undefined) => {
    const hash = key && byHash.has(key) ? key : undefined
    if (hash) return sel.selection.picked.includes(hash) ? sel.selection.picked : [hash]
    return sel.current
  }
  useHistoryKeys(keyScope ?? root, {
    rows: () => navKeys,
    current: () => selected,
    go,
    toggle: (key) => byHash.has(key) && sel.toggle(key),
    hasPicked: () => sel.selection.picked.length > 0,
    clear: sel.clear,
    action: onAction && ((id, key) => onAction(id, targets(key))),
  })

  // --- pointer: lane highlight, hover card ---
  const [card, setCard] = useState<{ commit: Commit; anchor: DOMRect; host: Element }>()
  const drawnCard = useFadeAway(card)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const resting = useRef<string>(undefined)
  const hovering = useReach()
  /** Puts up the card of `row` after a moment, in place of the one there is. */
  const show = (row: HTMLElement | null | undefined) => {
    const hash = row?.dataset.hash
    if (hash === resting.current) return
    resting.current = hash
    clearTimeout(timer.current)
    setCard((prev) => (prev ? undefined : prev))
    if (!row || !hash) return
    timer.current = setTimeout(() => {
      const commit = byHash.get(hash)
      // The card is drawn outside the list: the fade at the list's edge would cut it off.
      if (commit && row.isConnected) setCard({ commit, anchor: row.getBoundingClientRect(), host: row.closest('.ws-root') ?? document.body })
    }, HOVER_MS)
  }
  /** The pointer is on `row`, or on none. */
  const rest = (row: HTMLElement | null | undefined) =>
    row?.dataset.hash === resting.current ? hovering.stay() : hovering.move(() => show(row))
  /** Takes the card away, also one the pointer could still move into. */
  const dismiss = () => {
    hovering.reset()
    show(null)
  }
  useOnHide(() => {
    clearTimeout(timer.current)
    hovering.reset()
    resting.current = undefined
    setCard(undefined)
  })
  // Scrolling moves the row away from the card.
  useEffect(() => {
    const scroller = root.current?.closest<HTMLElement>('.ws-scroll')
    if (!scroller) return
    const hide = () => dismiss()
    scroller.addEventListener('scroll', hide, { passive: true })
    return () => scroller.removeEventListener('scroll', hide)
  })
  const rowOf = (target: EventTarget) => (target as Element).closest<HTMLElement>('.ws-commit')
  // The lane under the pointer is highlighted by a data attribute (no re-render per pointer move).
  const hover = (e: React.PointerEvent<HTMLDivElement>) => {
    // On the way from one row to the next, across the gap between them, nothing changes. The card is drawn elsewhere,
    // but its events still arrive here.
    if (e.target === e.currentTarget || !e.currentTarget.contains(e.target as Node)) return
    const row = rowOf(e.target)
    const lc = row?.dataset.lc
    if (lc === undefined) delete e.currentTarget.dataset.hl
    else e.currentTarget.dataset.hl = lc
    // Only a pointer that moves brings a card up. Rows also come to lie under a resting one, when a search is typed or
    // cleared or the list is read again: that takes down the card of the row that left, and puts up none.
    if (!e.buttons) rest(e.type === 'pointermove' || row?.dataset.hash === resting.current ? row : null)
  }

  const x = (l: number) => 12 + l * 14
  const width = x(layout.width) + 2
  const reach = shared.reach
  const dayHeading = (i: number) => (
    <div className="ws-day" role="presentation">
      <GraphGap row={layout.rows[firstOf(items[i])]} x={x} width={width} height={HEADING_H} gap={GAP} />
      <span>
        <T vars={groups[i].vars}>{groups[i].text}</T>
      </span>
    </div>
  )
  // A window that starts in the middle of a day still shows that day's heading (it is sticky, so it would be
  // on screen anyway); the space above it is shortened by its height so the rows stay where they belong.
  const carried = !table && windowed && first > 0 && !heading[first]
  const headRow = headAt >= 0 ? layout.rows[headAt] : undefined
  const wipRow: GraphRow = headRow
    ? { ...headRow, through: layout.rows[0].through.filter((l) => l !== headRow.lane) }
    : { lane: 0, incoming: false, through: [], targets: [], external: false, colors: [0] }
  const remotes = status.remotes.map((r) => r.name)

  const commitRow = (c: Commit, i: number, index: number) => {
    const row = layout.rows[index]
    const head = c.hash === status.head
    const merge = c.parents.length > 1
    const sync = outgoing.has(c.hash) ? 'out' : incoming.has(c.hash) ? 'in' : undefined
    const isPicked = picked.has(c.hash)
    const color = rowColor(row)
    const click = (e: MouseEvent) => {
      // The details open on a click, so the card would only repeat them over the rows below. It stays away until the pointer leaves the row.
      clearTimeout(timer.current)
      setCard(undefined)
      resting.current = c.hash
      sel.click(c.hash, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })
    }
    const multi = isPicked && sel.selection.picked.length > 1
    return (
      <button
        {...drag.rowProps(c.hash)}
        data-testid="history-row"
        data-hash={c.hash}
        data-nav={c.hash}
        data-flip-key={c.hash}
        data-motion-key={rowKeys[i]}
        data-picked={isPicked}
        className={'ws-commit' + (fresh.has(c.hash) ? ' hx-enter hx-new' : '')}
        aria-pressed={selected === c.hash}
        data-current={selected === c.hash}
        data-lc={color}
        data-merge={merge || undefined}
        data-ignored={ignored.has(c.hash) || undefined}
        data-head={head || undefined}
        data-dim={(shown.dimOthers && reach && !reach.has(c.hash)) || undefined}
        data-opened={(opened && index >= opened.from && index <= opened.to) || undefined}
        style={{ '--lc': lane(color), ...(opened ? stagger(index - opened.from) : null) } as CSSProperties}
        // Shift-click would select text across rows.
        onMouseDown={(e) => e.shiftKey && e.preventDefault()}
        onClick={click}
        onContextMenu={(e) => {
          rest(null)
          shared.context(
            e,
            multi
              ? selectionActions(shared, sel.selection.picked.flatMap((p) => byHash.get(p) ?? []))
              : commitActions(shared, c),
          )
        }}
      >
        <GraphCell
          row={row}
          x={x}
          width={width}
          height={h}
          gap={GAP}
          head={head}
          merge={merge}
          wipAbove={wip && i === 0 && head}
        />
        {isPicked && (
          <span className="hx-list-check hx-pop" role="img" aria-label={t('已勾选')}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
            </svg>
          </span>
        )}
        <span className="ws-commit-text">
          <span className="ws-commit-title">
            {c.refs && (
              <span className="ws-commit-refs">
                <RefChips refs={parseRefs(c.refs, remotes)} limit={table ? 4 : 2} />
              </span>
            )}
            <span className="ws-clip">{c.subject ? <Matched text={c.subject} needle={needle} /> : <T>（无标题）</T>}</span>
            <IgnoredTag marked={ignored.has(c.hash)} />
            {sync && (
              <span className="ws-sync-mark" data-dir={sync} {...tip(sync === 'out' ? t('尚未推送到上游') : t('上游有此提交，尚未拉取'))}>
                {sync === 'out' ? '↑' : '↓'}
              </span>
            )}
          </span>
          <small className="ws-commit-meta">
            <span className="hx-list-author">
              <Avatar name={c.author} small />
              <span className="ws-clip">{c.author}</span>
            </span>
            <code className="ws-commit-hash">{short(c.hash)}</code>
            <span className="ws-commit-time" {...tip(fullTime(c.date))}>
              <Ago date={c.date} />
            </span>
          </small>
        </span>
      </button>
    )
  }

  return (
    <div
      ref={root}
      data-list
      data-windowed={windowed || undefined}
      data-density={shown.density}
      className="ws-history"
      data-table={table || undefined}
      style={{ minWidth: width + 160, '--commit-h': h + 'px', '--list-gap': GAP + 'px' } as CSSProperties}
      onPointerOver={hover}
      onPointerMove={hover}
      onPointerLeave={(e) => {
        delete e.currentTarget.dataset.hl
        rest(null)
      }}
      onDragStart={(e) => e.currentTarget.contains(e.target as Node) && dismiss()}
      onFocus={(e) => {
        const row = rowOf(e.target)
        if (row?.matches(':focus-visible')) rest(row)
      }}
      onBlur={() => rest(null)}
      onKeyDown={() => card && dismiss()}
    >
      <div ref={indicator} className="shared-indicator hx-list-indicator" aria-hidden="true" />
      {wip && (
        <button type="button" className="hx-list-wip" data-testid="history-wip" onClick={onOpenWip}>
          <GraphCell wip row={wipRow} x={x} width={width} height={h} gap={GAP} head={false} merge={false} />
          <span className="hx-list-wip-label">
            <T vars={{ count: status.changes.length }}>{'{count} 个未提交更改'}</T>
          </span>
        </button>
      )}
      {/* The room of the rows left out; the list's gap follows it, and is part of that room. */}
      {windowed && first > 0 && <div aria-hidden="true" style={{ height: starts[first] - GAP - (carried ? HEADING_H + GAP : 0) }} />}
      {carried && dayHeading(first)}
      {items.slice(first, end).map((item, k) => {
        const i = first + k
        const key = navKeys[i]
        return (
          <Fragment key={rowKeys[i]}>
            {heading[i] && dayHeading(i)}
            {boundaryAt === i && (
              <div className="hx-list-boundary" data-testid="history-boundary" role="separator">
                <GraphGap row={layout.rows[firstOf(item)]} x={x} width={width} height={BOUNDARY_H} gap={GAP} />
                <span className="hx-list-boundary-line" />
                <span className="hx-list-boundary-label">
                  <T>以下已推送</T>
                </span>
              </div>
            )}
            {item.kind === 'commit' ? (
              commitRow(list[item.index], i, item.index)
            ) : (
              <button
                type="button"
                className="hx-list-fold"
                data-testid="history-collapsed"
                data-nav={key}
                data-flip-key={key}
                aria-label={t('展开 {count} 个折叠的提交', { count: item.count })}
                onClick={() => expand(item)}
              >
                <GraphFoldCell row={layout.rows[item.from]} x={x} width={width} height={h} gap={GAP} />
                <span className="hx-list-fold-label">
                  <T vars={{ count: item.count }}>{'… {count} 个提交'}</T>
                </span>
              </button>
            )}
          </Fragment>
        )
      })}
      {windowed && end < items.length && <div aria-hidden="true" style={{ height: starts[items.length] - starts[end] - GAP }} />}
      {drawnCard.shown &&
        createPortal(
          <HoverCard
            key={drawnCard.shown.commit.hash}
            commit={drawnCard.shown.commit}
            anchor={drawnCard.shown.anchor}
            shared={shared}
            leaving={drawnCard.leaving}
            reach={hovering}
            onLeave={() => rest(null)}
          />,
          drawnCard.shown.host,
        )}
    </div>
  )
}
