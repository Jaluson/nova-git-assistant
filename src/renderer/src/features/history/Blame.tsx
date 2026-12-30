// Blame: who last changed each line of a file, in blocks per commit, with a virtualised line list.
import { type CSSProperties, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { IconArrowLeft, IconClose, IconCommit, IconEyeOff, IconFileText, IconHistory, IconRewind } from '@/icons'
import type { BlameCommit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { readStored, usePersisted, writeStored } from '@/lib/persist'
import { highlight, langOf, type State, type Token } from '@/lib/highlight'
import { better, useSyntax } from '@/lib/syntax'
import { fullTime } from '@/lib/format'
import { Ago } from '@/ui/Ago'
import { Switch } from '@/ui/Switch'
import { EmptyState } from '@/ui/EmptyState'
import { tip } from '@/ui/Tooltip'
import { useRead } from '@/git/useRead'
import { useFadeAway } from '@/motion/presence'
import { HoverSurface, useReach } from '@/ui/Hover'
import { type Shared, short } from './types'
import {
  addIgnore,
  ageMix,
  ageRatios,
  clickSelection,
  ignoreKey,
  isGroupStart,
  lineGroups,
  type LineRange,
  lineRange,
  mergeGroups,
  parseIgnore,
  removeIgnore,
  ROW_H,
  visibleRows,
} from './blameModel'

/** Title bar shared by the file history, line history and blame panels. */
export function PanelHead({
  icon,
  title,
  sub,
  close,
  back,
  children,
}: {
  icon: ReactNode
  title: ReactNode
  sub?: ReactNode
  close: () => void
  back?: () => void
  children?: ReactNode
}) {
  const t = useTx()
  return (
    <header className="hx-blame-head">
      {back && (
        <button {...tip(t('返回上一个 Blame'))} aria-label={t('返回上一个 Blame')} onClick={back}>
          <IconArrowLeft />
        </button>
      )}
      <span className="hx-blame-head-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="hx-blame-head-title">
        <strong className="selectable" {...tip(typeof title === 'string' ? title : undefined)}>
          {title}
        </strong>
        {sub && <span>{sub}</span>}
      </div>
      <div className="hx-blame-head-tools">{children}</div>
      <button {...tip(t('关闭'))} aria-label={t('关闭')} onClick={close}>
        <IconClose />
      </button>
    </header>
  )
}

type Target = { path: string; hash?: string }
type Hover = { gi: number; top: number }

export function Blame(props: { shared: Shared; path: string; hash?: string; close: () => void }) {
  // A different file or commit opens a fresh panel (clean back stack and selection).
  return <BlameView key={props.path + '\0' + (props.hash ?? '')} {...props} />
}

function BlameView({ shared, path, hash, close }: { shared: Shared; path: string; hash?: string; close: () => void }) {
  const t = useTx()
  const [current, setCurrent] = useState<Target>({ path, hash })
  const [stack, setStack] = useState<Target[]>([])
  const [moves, setMoves] = usePersisted('blame-moves', true)
  const [ignore, setIgnoreList] = useState(() => parseIgnore(readStored<unknown[]>(ignoreKey(shared.id), [])))
  const [range, setRange] = useState<LineRange>()
  const [hover, setHover] = useState<Hover>()
  const anchor = useRef<number>(undefined)
  const dragging = useRef(false)
  const hoverTimer = useRef<number>(undefined)
  const scroller = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 600 })

  const setIgnore = (next: string[]) => {
    setIgnoreList(next)
    writeStored(ignoreKey(shared.id), next)
  }
  const { data, message } = useRead(
    shared.id,
    shared.status,
    { op: 'blame', path: current.path, hash: current.hash, moves, ...(ignore.length && { ignore }) },
    'rows',
  )

  const groups = useMemo(() => (data ? mergeGroups(data.groups) : []), [data])
  const total = data?.lines.length ?? 0
  /** Lines of the working tree that no commit has yet, all of them: they have no history to show. */
  const fresh = !!range && !!data && groups.every((g) => g.start > range.to || g.start + g.count <= range.from || !!data.commits[g.hash]?.uncommitted)
  const map = useMemo(() => lineGroups(groups, total), [groups, total])
  const ratios = useMemo(() => (data ? ageRatios(data.commits) : new Map<string, number>()), [data])
  // Highlight once per result: a line's state depends on the lines before it (block comments, strings).
  const tokens = useMemo<Token[][]>(() => {
    if (!data) return []
    const lang = langOf(current.path)
    let state: State = ''
    return data.lines.map((line) => {
      const result = highlight(line, lang, state)
      state = result.state
      return result.tokens
    })
  }, [data, current.path])
  // The whole file read at once, so that what is left open on one line colours the ones below it.
  const full = useSyntax(useMemo(() => (data ? [data.lines.join('\n')] : []), [data]), current.path)

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setScroll((s) => ({ ...s, height: el.clientHeight || s.height }))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [data])

  useEffect(() => {
    const stop = () => {
      dragging.current = false
    }
    window.addEventListener('mouseup', stop)
    return () => {
      window.removeEventListener('mouseup', stop)
      window.clearTimeout(hoverTimer.current)
    }
  }, [])

  const go = (target: Target, from: Target) => {
    setStack((s) => [...s, from])
    setCurrent(target)
    setRange(undefined)
    setHover(undefined)
    scroller.current?.scrollTo({ top: 0 })
  }
  const before = (c: BlameCommit) => {
    if (c.previous) go({ path: c.previous.path, hash: c.previous.hash }, current)
  }
  const back = () => {
    const last = stack.at(-1)
    if (!last) return
    setStack(stack.slice(0, -1))
    setCurrent(last)
    setRange(undefined)
    setHover(undefined)
  }

  const showHover = (gi: number, top: number, delay: number) => {
    window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setHover({ gi, top }), delay)
  }
  const hideHover = () => {
    window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setHover(undefined), 180)
  }
  const keepHover = () => window.clearTimeout(hoverTimer.current)
  const reach = useReach()
  /** The pointer came onto a line of block `gi`. An open card of that block stays where it is. */
  const onLine = (gi: number, top: number) =>
    hover?.gi === gi && reach.isOpen() ? reach.stay() : reach.move(() => showHover(gi, top, hover ? 60 : 320))
  const offLine = () => reach.move(hideHover)

  /** `lines`: the block that was clicked, whose history the menu also offers. */
  const menu = (e: MouseEvent<HTMLElement>, c: BlameCommit, lines?: { from: number; to: number }) => {
    e.preventDefault()
    shared.context(e, [
      ...(shared.open && lines && !c.uncommitted
        ? [
            {
              label: '查看这几行的历史',
              icon: <IconHistory />,
              run: () => shared.open!({ kind: 'lineHistory', path: current.path, ...lines, hash: current.hash }),
            },
          ]
        : []),
      ...(shared.goto && !c.uncommitted
        ? [{ label: '在历史中查看此提交', icon: <IconCommit />, run: () => shared.goto!(c.hash) }]
        : []),
      ...(c.previous
        ? [{ label: '此提交之前的 Blame', icon: <IconRewind />, run: () => before(c) }]
        : []),
      ...(!c.uncommitted
        ? [
            {
              label: '忽略此提交',
              icon: <IconEyeOff />,
              run: () => setIgnore(addIgnore(ignore, c.hash)),
              disabled: ignore.includes(c.hash) || ignore.length >= 100,
            },
            shared.copy(c.hash, '复制提交哈希'),
          ]
        : []),
    ])
  }

  const press = (line: number, shift: boolean) => {
    const next = clickSelection(anchor.current, line, shift, total)
    anchor.current = next.anchor
    setRange(next.range)
  }

  // What the card on a block says, kept as it was while the card fades out.
  const peek = useMemo(() => {
    const group = hover && groups[hover.gi]
    const commit = group && data?.commits[group.hash]
    return commit && { top: hover.top, group, commit }
  }, [hover, groups, data])
  const card = useFadeAway(peek)

  const { first, last } = visibleRows(scroll.top, scroll.height, total)
  const rows: ReactNode[] = []
  for (let i = first; i < last; i++) {
    const line = i + 1
    const gi = map[i]
    const group = groups[gi]
    const commit = group && data?.commits[group.hash]
    const start = !!group && (isGroupStart(groups, map, line) || i === first)
    const selected = !!range && line >= range.from && line <= range.to
    const style = {
      '--mix': `${ageMix(commit?.uncommitted ? 1 : (ratios.get(group?.hash ?? '') ?? 0))}%`,
    } as CSSProperties
    rows.push(
      <div
        key={line}
        className="hx-blame-row"
        style={style}
        data-testid={start ? 'blame-group' : undefined}
        data-hash={group?.hash}
        data-start={start ? group.start : undefined}
        data-count={start ? group.count : undefined}
        data-odd={gi % 2 === 1 || undefined}
        data-hover={hover?.gi === gi || undefined}
        data-selected={selected || undefined}
        onMouseEnter={() => {
          if (dragging.current) setRange(lineRange(anchor.current ?? line, line, total))
          if (commit) onLine(gi, i * ROW_H)
        }}
        onMouseLeave={offLine}
        onContextMenu={
          commit ? (e) => menu(e, commit, group && { from: group.start, to: group.start + group.count - 1 }) : undefined
        }
      >
        <div className="hx-blame-info">
          {start && commit && (
            <button
              className="hx-blame-info-btn"
              disabled={!!commit.uncommitted || !shared.goto}
              {...tip(commit.uncommitted ? t('尚未提交') : t('在历史中查看此提交'))}
              aria-label={
                commit.uncommitted ? t('尚未提交的行') : t('{author} 的提交 {hash}：{summary}', { author: commit.author, hash: short(commit.hash), summary: commit.summary })
              }
              onClick={() => shared.goto?.(commit.hash)}
              onFocus={() => showHover(gi, i * ROW_H, 0)}
              onBlur={offLine}
              onKeyDown={(e) => e.key === 'Escape' && setHover(undefined)}
            >
              {commit.uncommitted ? (
                <span className="hx-blame-wip">
                  <T>未提交</T>
                </span>
              ) : (
                <>
                  <span className="hx-blame-author">{commit.author}</span>
                  <span className="hx-blame-ago">
                    <Ago date={commit.date} />
                  </span>
                  <span className="hx-blame-summary">{commit.summary}</span>
                </>
              )}
            </button>
          )}
        </div>
        <button
          className="hx-blame-num"
          aria-label={t('第 {line} 行', { line })}
          aria-pressed={selected}
          onMouseDown={(e) => {
            if (e.button !== 0) return
            e.preventDefault()
            dragging.current = !e.shiftKey
            press(line, e.shiftKey)
          }}
          onClick={(e) => e.detail === 0 && press(line, e.shiftKey)}
        >
          {line}
        </button>
        <code className="hx-blame-code selectable">
          {tokens[i] && better(data!.lines[i], tokens[i], full?.[0]?.[i]).map((tk, n) => (tk.cls ? <span key={n} className={'tk-' + tk.cls}>{tk.text}</span> : tk.text))}
          {!data?.lines[i] && ' '}
        </code>
      </div>,
    )
  }

  const hovered = card.shown?.group
  const hoveredCommit = card.shown?.commit
  const title = current.path
  const view = (
    <>
      <div className="hx-blame-bar">
        <label className="hx-blame-opt">
          <span>
            <T>跟踪移动复制</T>
          </span>
          <Switch label="跟踪移动复制" checked={moves} onChange={setMoves} />
        </label>
        <details className="hx-blame-ignored">
          <summary>
            <IconEyeOff aria-hidden="true" />
            <T>已忽略的提交</T> {ignore.length}
          </summary>
          <div className="hx-blame-ignored-list">
            {ignore.length === 0 && (
              <span className="hx-blame-hint">
                <T>悬停色块或右键选择「忽略此提交」，可穿透格式化类提交看到真正的作者。</T>
              </span>
            )}
            {ignore.map((h) => (
              <span key={h} className="hx-blame-ignored-item">
                <code>{short(h)}</code>
                <button {...tip(t('不再忽略'))} aria-label={t('不再忽略 {hash}', { hash: short(h) })} onClick={() => setIgnore(removeIgnore(ignore, h))}>
                  <IconClose />
                </button>
              </span>
            ))}
          </div>
        </details>
        {range && (
          <div className="hx-blame-selection" role="status">
            <span>
              {range.from === range.to ? (
                <T vars={{ line: range.from }}>{'已选第 {line} 行'}</T>
              ) : (
                <T vars={{ from: range.from, to: range.to }}>{'已选第 {from}–{to} 行'}</T>
              )}
            </span>
            {shared.open && (
              <button
                className="secondary"
                disabled={fresh}
                {...tip(fresh ? t('尚未提交的行') : '')}
                onClick={() =>
                  shared.open!({ kind: 'lineHistory', path: current.path, from: range.from, to: range.to, hash: current.hash })
                }
              >
                <IconHistory aria-hidden="true" />
                <T>查看这几行的历史</T>
              </button>
            )}
            <button {...tip(t('取消选择'))} aria-label={t('取消选择')} onClick={() => setRange(undefined)}>
              <IconClose />
            </button>
          </div>
        )}
      </div>
      {message ? (
        message
      ) : !data ? null : total === 0 ? (
        <EmptyState icon={<IconFileText aria-hidden="true" />} title={<T>这个文件没有内容</T>} text={<T>空文件没有可追溯的行。</T>} />
      ) : (
        <div className="hx-blame-body">
          <div
            className="hx-blame-scroll"
            ref={scroller}
            role="region"
            aria-label={t('逐行追溯')}
            onScroll={(e) => {
              const { scrollTop, scrollLeft } = e.currentTarget
              e.currentTarget.toggleAttribute('data-left', scrollLeft > 1)
              // Moving sideways draws no other rows.
              setScroll((s) => (s.top === scrollTop ? s : { ...s, top: scrollTop }))
            }}
          >
            <div className="hx-blame-rows" style={{ height: total * ROW_H, paddingTop: first * ROW_H }}>
              {rows}
            </div>
          </div>
          {card.shown && hovered && hoveredCommit && (
            <HoverSurface
              reach={reach}
              shows={card.shown.group.start}
              onEnter={keepHover}
              onLeave={offLine}
              className="hx-blame-card"
              data-fade
              data-leaving={card.leaving || undefined}
              style={{ top: Math.max(0, Math.min(card.shown.top - scroll.top + ROW_H + 2, scroll.height - 150)) }}
              onKeyDown={(e) => e.key === 'Escape' && setHover(undefined)}
            >
              <strong className="selectable">{hoveredCommit.summary}</strong>
              <span className="hx-blame-card-meta">
                {hoveredCommit.uncommitted ? (
                  <T>尚未提交的更改</T>
                ) : (
                  <>
                    {hoveredCommit.author} · {fullTime(hoveredCommit.date)} · <code>{short(hoveredCommit.hash)}</code>
                  </>
                )}
              </span>
              <span className="hx-blame-card-meta">
                <T vars={{ count: hovered.count }}>{'这一块共 {count} 行'}</T>
                {hovered.origPath !== current.path && (
                  <>
                    {' · '}
                    <T vars={{ from: hovered.origPath }}>{'移动自 {from}'}</T>
                  </>
                )}
              </span>
              <div className="hx-blame-card-actions">
                {!hoveredCommit.uncommitted && shared.goto && (
                  <button className="secondary" onClick={() => shared.goto!(hoveredCommit.hash)}>
                    <IconCommit aria-hidden="true" />
                    <T>在历史中查看</T>
                  </button>
                )}
                {hoveredCommit.previous && (
                  <button className="secondary" onClick={() => before(hoveredCommit)}>
                    <IconRewind aria-hidden="true" />
                    <T>此提交之前的 Blame</T>
                  </button>
                )}
                {!hoveredCommit.uncommitted && (
                  <button
                    className="secondary"
                    disabled={ignore.includes(hoveredCommit.hash) || ignore.length >= 100}
                    onClick={() => setIgnore(addIgnore(ignore, hoveredCommit.hash))}
                  >
                    <IconEyeOff aria-hidden="true" />
                    <T>忽略此提交</T>
                  </button>
                )}
              </div>
            </HoverSurface>
          )}
        </div>
      )}
    </>
  )
  return (
    <section className="hx-blame-panel" data-testid="blame-panel" aria-label={t('Blame：{path}', { path: title })}>
      <PanelHead
        icon={<IconFileText />}
        title={title}
        sub={current.hash ? <T vars={{ hash: short(current.hash) }}>{'位于提交 {hash}'}</T> : <T>工作区中的文件</T>}
        close={close}
        back={stack.length ? back : undefined}
      />
      {view}
    </section>
  )
}
