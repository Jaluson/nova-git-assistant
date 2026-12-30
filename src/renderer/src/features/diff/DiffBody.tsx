import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconChevronDown, IconFile, IconFileText, IconMinus, IconPlus, IconUndo, IconUnfold } from '@/icons'
import { createPortal } from 'react-dom'
import type { PatchMode } from '@shared/patch'
import { useSyntax } from '@/lib/syntax'
import { changeMarks, type DiffLine, type Mark, type ParsedDiff, splitRows } from '@/lib/diffParse'
import { T, useTx } from '@/lib/i18n'
import { scrollBehavior } from '@/motion/timing'
import { EmptyState } from '@/ui/EmptyState'
import { tip } from '@/ui/Tooltip'
import { BIG_DIFF, countLines, decorate, type Decorated, recolor, sidesOf } from './decorate'

/** Syntax tokens with changed ranges cut in as <mark>. */
function Code({ text, d }: { text: string; d: Decorated }) {
  if (!text) return <code> </code>
  const out: ReactNode[] = []
  let at = 0
  let r = 0
  const ranges = d.ranges ?? []
  for (const t of d.tokens) {
    let offset = 0
    while (offset < t.text.length) {
      const pos = at + offset
      while (r < ranges.length && ranges[r][1] <= pos) r++
      const inside = r < ranges.length && ranges[r][0] <= pos
      const end = Math.min(t.text.length, (inside ? ranges[r][1] : (ranges[r]?.[0] ?? Infinity)) - at)
      const piece = t.text.slice(offset, end)
      const span = t.cls ? (
        <span key={out.length} className={'tk-' + t.cls}>
          {piece}
        </span>
      ) : (
        piece
      )
      out.push(inside ? <mark key={out.length}>{span}</mark> : span)
      offset = end
    }
    at += t.text.length
  }
  return <code>{out}</code>
}

export type Selection = { hunk: number; from: number; to: number }

function lineClass(line: DiffLine, d: Decorated | undefined, selected: boolean) {
  return (
    'ws-line ws-' +
    (line.kind === 'note' ? 'eof' : line.kind) +
    (d?.spaceOnly ? ' ws-spaceonly' : '') +
    (selected ? ' ws-picked' : '')
  )
}
const changeOf = (line: DiffLine) => (line.kind === 'add' || line.kind === 'del' ? line.kind : undefined)

/** What a line-level operation needs from the diff on screen. */
export type Patcher = {
  side: 'work' | 'index'
  busy: boolean
  run: (mode: PatchMode, hunk: number, from: number, to: number, header: string) => void
}

export function DiffBody({
  parsed,
  path,
  wrap,
  split,
  expand,
  flow,
  select,
  selection,
  patcher,
  root,
}: {
  parsed: ParsedDiff
  path: string
  wrap: boolean
  split: boolean
  expand?: (more: number) => void
  flow: boolean
  selection?: Selection
  select: (s: Selection | undefined) => void
  patcher?: Patcher
  root: HTMLElement | null
}) {
  const t = useTx()
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())
  /** The hunk unfolded last: only its lines rise into place, not those of a diff that has just been opened. */
  const [unfolded, setUnfolded] = useState<number>()
  const simple = useMemo(() => decorate(parsed.hunks, path), [parsed, path])
  const full = useSyntax(useMemo(() => sidesOf(parsed.hunks), [parsed]), path)
  const decorated = useMemo(() => (full ? recolor(parsed.hunks, simple, full) : simple), [parsed, simple, full])
  const big = useMemo(() => countLines(parsed.hunks) > BIG_DIFF, [parsed])
  const marks = useMemo(() => changeMarks(parsed, split, folded), [parsed, split, folded])
  const frame = useRef<HTMLDivElement>(null)
  const code = useRef<HTMLDivElement>(null)
  // Edge fades show that a long line continues past the visible area.
  useLayoutEffect(() => {
    const el = code.current
    if (!el) return
    const update = () => {
      frame.current!.dataset.left = String(el.scrollLeft > 1)
      frame.current!.dataset.right = String(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    }
    // The right fade stops short of a vertical scrollbar. One that comes or goes resizes the box: no need on scroll.
    const resize = () => {
      frame.current!.style.setProperty('--ws-scrollbar', `${el.offsetWidth - el.clientWidth}px`)
      update()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [wrap, split, folded, parsed])
  // N / P from the keyboard jump between hunks of the visible diff.
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind !== 'hunk' || !code.current?.offsetParent) return
      const heads = [...code.current.querySelectorAll<HTMLElement>('.ws-hunk-head')]
      const scroller = flow ? code.current.closest('.ws-flow') : code.current
      if (!heads.length || !scroller) return
      const top = scroller.getBoundingClientRect().top + (flow ? 48 : 0)
      const positions = heads.map((h) => h.getBoundingClientRect().top - top)
      const target =
        step > 0 ? heads[positions.findIndex((p) => p > 4)] : heads[positions.findLastIndex((p) => p < -4)]
      target?.scrollIntoView({ block: 'start', behavior: scrollBehavior() })
      target?.focus({ preventScroll: true })
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  }, [flow])
  const pick = (hunk: number, i: number, e: MouseEvent) => {
    if (e.shiftKey && selection?.hunk === hunk)
      select({ hunk, from: Math.min(selection.from, i), to: Math.max(selection.from, i) })
    else if (selection?.hunk === hunk && selection.from === i && selection.to === i) select(undefined)
    else select({ hunk, from: i, to: i })
  }
  const picked = (h: number, i: number) => selection?.hunk === h && i >= selection.from && i <= selection.to
  const gutter = (h: number, i: number, n: number | undefined, label: string) => (
    <span
      className="ln"
      {...tip(n === undefined
          ? undefined
          : t(label === '新' ? '新行 {n} · 单击选中，Shift+单击扩展选区' : '旧行 {n} · 单击选中，Shift+单击扩展选区', { n }))}
      onClick={(e) => pick(h, i, e)}
    >
      {n ?? ''}
    </span>
  )
  const sign = (line: DiffLine) => (
    <span className="sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</span>
  )
  if (parsed.binary)
    return (
      <EmptyState
        icon={<IconFile aria-hidden="true" />}
        title={<T>二进制文件</T>}
        text={<T>无法以文本显示差异，请在本地程序中查看。</T>}
      />
    )
  if (!parsed.hunks.length)
    return (
      <EmptyState
        icon={<IconFileText aria-hidden="true" />}
        title={<T>没有内容差异</T>}
        text={parsed.notes.length ? <T>只有文件属性发生了变化。</T> : <T>文件为空或内容未变化，或仅有被忽略的空白变化。</T>}
      />
    )
  return (
    <div className="ws-code-frame" ref={frame}>
      <div
        ref={code}
        className="ws-code selectable"
        data-wrap={wrap || split || undefined}
        data-split={split || undefined}
        data-big={big || undefined}
        tabIndex={0}
        aria-label={t('文件差异')}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && selection) {
            e.stopPropagation()
            select(undefined)
          }
        }}
      >
        {parsed.hunks.map((hunk, h) => {
          const fold = folded.has(h)
          const lines = decorated[h]
          return (
            <div className="ws-hunk" key={h}>
              {!!hunk.hidden && (
                <div className="ws-gap">
                  <span {...tip(t('⋯ 隐藏了 {count} 行未改动的内容', { count: hunk.hidden }))}>
                    <T vars={{ count: hunk.hidden }}>{'隐藏了 {count} 行'}</T>
                  </span>
                  {expand && (
                    <>
                      <button aria-label={t('每处多显示 20 行')} {...tip(t('每处多显示 20 行'))} onClick={() => expand(20)}>
                        <IconUnfold aria-hidden="true" />
                        +20
                      </button>
                      <button aria-label={t('显示完整文件')} {...tip(t('显示完整文件'))} onClick={() => expand(Infinity)}>
                        <T>完整文件</T>
                      </button>
                    </>
                  )}
                </div>
              )}
              <div className="ws-hunk-bar">
                <button
                  className="ws-hunk-head"
                  aria-expanded={!fold}
                  {...tip(`${hunk.header}\n${fold ? t('展开此块') : t('折叠此块')}`)}
                  onClick={() => {
                    setFolded((prev) => {
                      const next = new Set(prev)
                      if (fold) next.delete(h)
                      else next.add(h)
                      return next
                    })
                    setUnfolded(fold ? h : undefined)
                  }}
                >
                  <IconChevronDown aria-hidden="true" />
                  {hunk.section ? (
                    <span className="ws-clip ws-section">{hunk.section}</span>
                  ) : (
                    <span className="ws-section-none">
                      <T vars={{ n: hunk.newStart }}>{'第 {n} 行'}</T>
                    </span>
                  )}
                  <code>{hunk.header}</code>
                </button>
                {patcher && !split && (
                  <span className="ws-hunk-actions">
                    <button
                      disabled={patcher.busy}
                      {...tip(patcher.side === 'work' ? t('暂存此块') : t('取消暂存此块'))}
                      onClick={() =>
                        patcher.run(patcher.side === 'work' ? 'stage' : 'unstage', h, 0, hunk.lines.length - 1, hunk.header)
                      }
                    >
                      {patcher.side === 'work' ? <IconPlus aria-hidden="true" /> : <IconMinus aria-hidden="true" />}
                      {patcher.side === 'work' ? <T>暂存此块</T> : <T>取消暂存此块</T>}
                    </button>
                    {patcher.side === 'work' && (
                      <button
                        className="danger"
                        disabled={patcher.busy}
                        {...tip(t('丢弃此块的未暂存修改'))}
                        onClick={() => patcher.run('discard', h, 0, hunk.lines.length - 1, hunk.header)}
                      >
                        <IconUndo aria-hidden="true" />
                        <T>丢弃此块</T>
                      </button>
                    )}
                  </span>
                )}
              </div>
              <div className="ws-hunk-fold" data-folded={fold || undefined} data-unfolded={unfolded === h || undefined}>
                <div className="ws-hunk-lines">
                  {split
                    ? splitRows(hunk.lines).map(({ left, right }, r) => (
                        <div
                          className="ws-srow"
                          key={r}
                          data-change={
                            [left, right].some((i) => i !== undefined && changeOf(hunk.lines[i]))
                              ? 'yes'
                              : undefined
                          }
                        >
                          {[left, right].map((i, side) => {
                            if (i === undefined) return <div className="ws-half ws-blank" key={side} />
                            const line = hunk.lines[i]
                            const n = side ? line.new : line.old
                            return (
                              <div className={lineClass(line, lines[i], picked(h, i)) + ' ws-half'} key={side}>
                                {gutter(h, i, n, side ? '新' : '旧')}
                                {sign(line)}
                                <Code text={line.text} d={lines[i]} />
                              </div>
                            )
                          })}
                        </div>
                      ))
                    : hunk.lines.map((line, i) => (
                        <div className={lineClass(line, lines[i], picked(h, i))} key={i} data-change={changeOf(line)}>
                          {gutter(h, i, line.old, '旧')}
                          {gutter(h, i, line.new, '新')}
                          {sign(line)}
                          {line.kind === 'note' ? (
                            <code>
                              <T>{line.text}</T>
                            </code>
                          ) : (
                            <Code text={line.text} d={lines[i]} />
                          )}
                        </div>
                      ))}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <span className="ws-fade" data-side="left" aria-hidden="true" />
      <span className="ws-fade" data-side="right" aria-hidden="true" />
      <Overview root={root} flow={flow} marks={marks} layout={`${wrap}${split}${folded.size}`} />
    </div>
  )
}

/**
 * Change map beside the scrollbar of the scrolling area: one tick per run of added or removed
 * lines. The map stands for everything that scrolls, of which a flowed diff is only a part.
 * Clicking jumps there.
 */
function Overview({ root, flow, marks, layout }: { root: HTMLElement | null; flow: boolean; marks: Mark[]; layout: string }) {
  const t = useTx()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // The part of the scroll height the code takes up; unset while nothing scrolls.
  const [span, setSpan] = useState<{ top: number; size: number }>()
  const scrollerOf = (el: HTMLElement) =>
    (flow ? el.closest<HTMLElement>('.ws-flow') : el.querySelector<HTMLElement>('.ws-code')) ?? null
  useLayoutEffect(() => {
    if (!root) return
    const scroller = scrollerOf(root)
    const target = flow
      ? root.closest('.ws-detail')?.querySelector<HTMLElement>(':scope > .ws-overview-slot')
      : root.querySelector<HTMLElement>('.ws-overview-slot')
    setSlot(target ?? null)
    const code = root.querySelector<HTMLElement>('.ws-code')
    if (!scroller || !code) return setSpan(undefined)
    const measure = () => {
      const { scrollHeight, clientHeight, scrollTop } = scroller
      if (scrollHeight <= clientHeight) return setSpan(undefined)
      // Code that scrolls by itself is the whole of it. In a flowed commit the message comes first.
      const own = code === scroller
      const top = own ? 0 : (code.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scrollTop) / scrollHeight
      // Without the room under the last line and the horizontal scrollbar, which hold no rows.
      const size = own ? 1 : (code.clientHeight - parseFloat(getComputedStyle(code).paddingBottom)) / scrollHeight
      setSpan((prev) => (prev?.top === top && prev.size === size ? prev : { top, size }))
    }
    measure()
    // Folding a hunk or collapsing the commit text changes the scroll height.
    const observer = new ResizeObserver(measure)
    for (const el of [scroller, root, ...scroller.children]) observer.observe(el)
    return () => observer.disconnect()
  }, [root, flow, marks, layout])
  if (!slot || !span || !marks.length) return null
  const shown = marks.length > 600 ? marks.filter((_, i) => i % Math.ceil(marks.length / 600) === 0) : marks
  return createPortal(
    <div
      className="ws-overview"
      aria-hidden="true"
      {...tip(t('差异概览：单击跳转'))}
      onClick={(e) => {
        const scroller = root && scrollerOf(root)
        if (!scroller) return
        const r = e.currentTarget.getBoundingClientRect()
        const fraction = (e.clientY - r.top) / r.height
        scroller.scrollTo({ top: fraction * scroller.scrollHeight - scroller.clientHeight / 2 })
      }}
    >
      {shown.map((m, i) => (
        <i
          key={i}
          data-kind={m.kind}
          style={{ top: `${(span.top + m.top * span.size) * 100}%`, height: `max(2px, ${m.height * span.size * 100}%)` }}
        />
      ))}
    </div>,
    slot,
  )
}
