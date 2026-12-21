// Owner: R1. The commit list with its graph, day headings and windowing.
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Commit } from '../../../shared/ipc'
import { commitGraph } from '../commitGraph'
import { GraphCell, GraphGap } from './GraphCell'
import { Avatar, RefChips, Ui } from '../components'
import { Ago } from '../Ago'
import { blockStarts, visibleRange, WINDOW_MIN } from '../historyWindow'
import { dayGroup, fullTime, parseRefs, splitMatches, type Phrase } from '../format'
import { T, useTx } from '../i18n'
import { commitActions } from './commitActions'
import { lane, short, type Shared } from './types'

/** Identity of a day bucket: its text and values, so two months of the same name stay apart. */
const dayKey = (p: Phrase) => p.text + JSON.stringify(p.vars ?? {})

/** Text with case-insensitive matches of the search wrapped in <mark>. */
function Matched({ text, needle }: { text: string; needle: string }) {
  return splitMatches(text, needle).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

const HEADING_H = 26

export function HistoryList({
  list,
  selected,
  choose,
  shared,
  needle,
  scrollTo,
  scrolled,
}: {
  list: Commit[]
  selected?: string
  choose: (hash: string) => void
  shared: Shared
  needle: string
  /** A commit to bring into view as soon as it is in `list`; `scrolled` is called once it has been. */
  scrollTo?: { hash: string }
  scrolled: () => void
}) {
  const t = useTx()
  const graph = useMemo(() => commitGraph(list), [list])
  const compact = useContext(Ui)!.prefs.density === 'compact'
  const h = compact ? 38 : 44
  // A day heading starts each run of commits of one day.
  const groups = useMemo(() => list.map((c) => dayGroup(c.date)), [list])
  const heading = useMemo(() => groups.map((g, i) => i === 0 || dayKey(groups[i - 1]) !== dayKey(g)), [groups])
  // A long list is windowed: only the rows near the viewport exist, the rest is empty space of the same height.
  const windowed = list.length > WINDOW_MIN
  const starts = useMemo(() => blockStarts(heading, h, HEADING_H), [heading, h])
  const root = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState<[number, number]>([0, 0])
  useLayoutEffect(() => {
    const el = root.current
    const scroller = el?.closest<HTMLElement>('.ws-scroll')
    if (!windowed || !el || !scroller) return
    let frame = 0
    const read = () => {
      frame = 0
      // How far the viewport's top edge is below the top of the list.
      const top = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top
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
  }, [windowed, starts])
  const [first, end] = windowed ? [Math.min(range[0], list.length), Math.min(Math.max(range[1], 1), list.length)] : [0, list.length]
  useEffect(() => {
    if (!scrollTo) return
    const at = list.findIndex((c) => c.hash === scrollTo.hash)
    if (at < 0) return
    const el = root.current
    const scroller = el?.closest<HTMLElement>('.ws-scroll')
    if (windowed && el && scroller) {
      // The row may not exist yet: go by its known place and let the window follow the scroll.
      const listTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      const rowTop = starts[at] + (heading[at] ? HEADING_H : 0)
      scroller.scrollTop = listTop + rowTop - (scroller.clientHeight - h) / 2
    } else el?.querySelector('.ws-commit[aria-pressed="true"]')?.scrollIntoView({ block: 'center' })
    scrolled()
  }, [scrollTo, list, windowed, starts, heading, h, scrolled])
  const { status } = shared
  const remotes = status.remotes.map((r) => r.name)
  const outgoing = useMemo(() => new Set(status.outgoing), [status.outgoing])
  const incoming = useMemo(() => new Set(status.incoming), [status.incoming])
  const x = (l: number) => 14 + l * 16
  const width = x(graph.width) + 2
  // The lane under the pointer is highlighted by a data attribute (no re-render per pointer move).
  const hover = (e: React.PointerEvent<HTMLDivElement>) => {
    const lc = (e.target as Element).closest<HTMLElement>('.ws-commit')?.dataset.lc
    if (lc === undefined) delete e.currentTarget.dataset.hl
    else e.currentTarget.dataset.hl = lc
  }
  // Lines draw themselves in once when the history first appears.
  const [draw, setDraw] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setDraw(false), 1000)
    return () => clearTimeout(timer)
  }, [])
  const dayHeading = (i: number) => {
    const row = graph.rows[i]
    return (
      <div className="ws-day" role="presentation">
        <GraphGap row={row} x={x} width={width} height={HEADING_H} />
        <span>
          <T vars={groups[i].vars}>{groups[i].text}</T>
        </span>
      </div>
    )
  }
  // A window that starts in the middle of a day still shows that day's heading (it is sticky, so it would be
  // on screen anyway); the space above it is shortened by its height so the rows stay where they belong.
  const carried = windowed && first > 0 && !heading[first]
  return (
    <div
      ref={root}
      data-list
      data-windowed={windowed || undefined}
      className="ws-history"
      data-draw={draw || undefined}
      style={{ minWidth: width + 160 }}
      onPointerOver={hover}
      onPointerLeave={(e) => delete e.currentTarget.dataset.hl}
    >
      {windowed && <div aria-hidden="true" style={{ height: starts[first] - (carried ? HEADING_H : 0) }} />}
      {carried && dayHeading(first)}
      {list.slice(first, end).map((c, k) => {
        const i = first + k
        const row = graph.rows[i]
        const head = c.hash === status.head
        const merge = c.parents.length > 1
        const parents = c.parents.map(short).join(', ') || t('无')
        const sync = outgoing.has(c.hash) ? 'out' : incoming.has(c.hash) ? 'in' : undefined
        return (
          <div key={c.hash} role="none" style={{ display: 'contents' }}>
            {heading[i] && dayHeading(i)}
            <button
              className="ws-commit"
              aria-pressed={selected === c.hash}
              data-current={selected === c.hash}
              data-lc={row.lane % 6}
              data-merge={merge || undefined}
              data-head={head || undefined}
              style={{ '--lc': lane(row.lane) } as CSSProperties}
              title={[c.subject, `${c.author} · ${fullTime(c.date)}`, c.hash, `${t('父提交')} ${parents}`].join('\n')}
              onClick={() => choose(c.hash)}
              onContextMenu={(e) => shared.context(e, commitActions(shared, c))}
            >
              <GraphCell row={row} x={x} width={width} height={h} head={head} selected={selected === c.hash} merge={merge} />
              <Avatar name={c.author} small />
              <span className="sr-only">{c.author}</span>
              <span className="ws-commit-text">
                <span className="ws-commit-title">
                  <span className="ws-clip">
                    {c.subject ? (
                      <Matched text={c.subject} needle={needle} />
                    ) : (
                      <T>（无标题）</T>
                    )}
                  </span>
                  {sync && (
                    <span
                      className="ws-sync-mark"
                      data-dir={sync}
                      title={sync === 'out' ? t('尚未推送到上游') : t('上游有此提交，尚未拉取')}
                    >
                      {sync === 'out' ? '↑' : '↓'}
                    </span>
                  )}
                </span>
                <small className="ws-commit-meta">
                  {c.refs && (
                    <span className="ws-commit-refs">
                      <RefChips refs={parseRefs(c.refs, remotes)} limit={2} />
                    </span>
                  )}
                  <code className="ws-commit-hash">{short(c.hash)}</code>
                  <span className="ws-commit-time">
                    <Ago date={c.date} />
                  </span>
                </small>
              </span>
            </button>
          </div>
        )
      })}
      {windowed && <div aria-hidden="true" style={{ height: starts[list.length] - starts[end] }} />}
    </div>
  )
}
