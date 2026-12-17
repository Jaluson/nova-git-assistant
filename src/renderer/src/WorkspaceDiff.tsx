import {
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown,
  Columns2,
  Copy,
  Ellipsis,
  FileArchive,
  FileCode2,
  FileCog,
  FileImage,
  FileJson,
  FileText,
  File,
  FileType,
  FoldVertical,
  Rows3,
  RotateCw,
  Pilcrow,
  TriangleAlert,
  UnfoldVertical,
  WrapText,
  type LucideIcon,
} from 'lucide-react'
import type { Command, Output, Result, Status } from '../../shared/ipc'
import { parseDiff, splitRows, type DiffLine, type Hunk, type ParsedDiff } from './diffParse'
import { fileKind, splitPath, type FileKind } from './format'
import { highlight, langOf, type State as LexState, type Token } from './highlight'
import { changedRanges, pairLines, whitespaceOnly, type Range } from './wordDiff'
import { Skeleton, Ui, type Option } from './components'

type ReadCommand = Extract<Command, { op: keyof Output }>
export type Menu = (event: MouseEvent<HTMLElement>, actions: Option[]) => void

/**
 * Loads a read-only Git command for the current status. A result is only shown for the
 * request that produced it, so a slow older answer never replaces a newer selection.
 */
export function useRead<C extends ReadCommand>(
  id: string,
  status: Status,
  command: C,
  skeleton: 'text' | 'rows' | 'code' = 'text',
) {
  const key = JSON.stringify(command)
  const [attempt, retry] = useState(0)
  const [result, set] = useState<{
    key: string
    status: Status
    attempt: number
    data?: Result<C>
    error?: string
  }>()
  useEffect(() => {
    let active = true
    const request = { key, status, attempt }
    window.nova.run(id, JSON.parse(key) as C).then(
      (data) => {
        if (active) set({ ...request, data })
      },
      (error) => {
        if (active) set({ ...request, error: String(error) })
      },
    )
    return () => {
      active = false
    }
  }, [id, key, status, attempt])
  const current =
    result?.key === key && result.status === status && result.attempt === attempt ? result : undefined
  const message = !current ? (
    <Skeleton kind={skeleton} lines={skeleton === 'text' ? 3 : 8} />
  ) : current.error ? (
    <div className="ws-note ws-error selectable" role="alert">
      <TriangleAlert aria-hidden="true" />
      <span>{current.error.replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/, '')}</span>
      <button className="secondary" onClick={() => retry((n) => n + 1)}>
        <RotateCw aria-hidden="true" />
        重试
      </button>
    </div>
  ) : null
  return { data: current?.data, message }
}

export const fileIcons: Record<FileKind, LucideIcon> = {
  code: FileCode2,
  data: FileJson,
  image: FileImage,
  doc: FileText,
  style: FileType,
  config: FileCog,
  archive: FileArchive,
  file: File,
}

export function FileIcon({ path }: { path: string }) {
  const kind = fileKind(path)
  const Icon = fileIcons[kind]
  return <Icon aria-hidden="true" className="ws-file-icon" data-kind={kind} />
}

/** File name in bold followed by its directory in a muted tone. */
export function PathLabel({ path, oldPath }: { path: string; oldPath?: string }) {
  const [dir, name] = splitPath(path)
  return (
    <span className="ws-path" title={oldPath ? `${oldPath} → ${path}` : path}>
      <span className="ws-name">{name}</span>
      {oldPath && <span className="ws-dir">← {oldPath}</span>}
      {dir && <span className="ws-dir">{dir.slice(0, -1)}</span>}
    </span>
  )
}

export function Stat({ added, removed }: { added: number; removed: number }) {
  if (added < 0) return <span className="stat muted">二进制</span>
  return (
    <span className="stat" aria-label={`新增 ${added} 行，删除 ${removed} 行`}>
      <span className="add">+{added}</span>
      <span className="del">−{removed}</span>
    </span>
  )
}

/** Proportional green/red bar for a change size. */
export function StatBar({ added, removed }: { added: number; removed: number }) {
  const total = added + removed
  if (total <= 0) return null
  const blocks = 5
  const green = Math.round((added / total) * blocks)
  return (
    <span className="statbar" aria-hidden="true">
      {Array.from({ length: blocks }, (_, i) => (
        <i key={i} data-kind={i < green ? 'add' : 'del'} />
      ))}
    </span>
  )
}

/** Per-line render data: syntax tokens and the ranges that changed against its partner line. */
type Decorated = { tokens: Token[]; ranges?: Range[]; spaceOnly?: boolean }

function decorate(hunks: Hunk[], path: string): Decorated[][] {
  const lang = langOf(path)
  return hunks.map((hunk) => {
    let before: LexState = ''
    let after: LexState = ''
    const partners = pairLines(hunk.lines)
    return hunk.lines.map((line, i): Decorated => {
      if (line.kind === 'note') return { tokens: [{ text: line.text }] }
      const lexed = highlight(line.text, lang, line.kind === 'del' ? before : after)
      if (line.kind !== 'add') before = lexed.state
      if (line.kind !== 'del') after = lexed.state
      const partner = partners.get(i)
      if (partner === undefined) return { tokens: lexed.tokens }
      const other = hunk.lines[partner].text
      const [a, b] = line.kind === 'del' ? [line.text, other] : [other, line.text]
      const ranges = changedRanges(a, b)
      return {
        tokens: lexed.tokens,
        ranges: ranges?.[line.kind === 'del' ? 0 : 1],
        spaceOnly: whitespaceOnly(a, b),
      }
    })
  })
}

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

type Selection = { hunk: number; from: number; to: number }

function lineClass(line: DiffLine, d: Decorated | undefined, selected: boolean) {
  return (
    'ws-line ws-' +
    (line.kind === 'note' ? 'eof' : line.kind) +
    (d?.spaceOnly ? ' ws-spaceonly' : '') +
    (selected ? ' ws-picked' : '')
  )
}

function DiffBody({
  parsed,
  path,
  wrap,
  split,
  expand,
  flow,
  select,
  selection,
}: {
  parsed: ParsedDiff
  path: string
  wrap: boolean
  split: boolean
  expand?: (more: number) => void
  flow: boolean
  selection?: Selection
  select: (s: Selection | undefined) => void
}) {
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())
  const decorated = useMemo(() => decorate(parsed.hunks, path), [parsed, path])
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
    update()
    const observer = new ResizeObserver(update)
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
      target?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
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
      title={n === undefined ? undefined : `${label} ${n} · 单击选中，Shift+单击扩展选区`}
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
      <div className="ws-empty">
        <File aria-hidden="true" />
        <strong>二进制文件</strong>
        <span>无法以文本显示差异，请在本地程序中查看。</span>
      </div>
    )
  if (!parsed.hunks.length)
    return (
      <div className="ws-empty">
        <FileText aria-hidden="true" />
        <strong>没有内容差异</strong>
        <span>{parsed.notes.length ? '只有文件属性发生了变化。' : '文件为空或内容未变化，或仅有被忽略的空白变化。'}</span>
      </div>
    )
  return (
    <div className="ws-code-frame" ref={frame}>
      <div
        ref={code}
        className="ws-code selectable"
        data-wrap={wrap || split || undefined}
        data-split={split || undefined}
        tabIndex={0}
        aria-label="文件差异"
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
                  <span>⋯ 隐藏了 {hunk.hidden} 行未改动的内容</span>
                  {expand && (
                    <>
                      <button onClick={() => expand(20)}>
                        <UnfoldVertical aria-hidden="true" />
                        每处多显示 20 行
                      </button>
                      <button onClick={() => expand(Infinity)}>显示完整文件</button>
                    </>
                  )}
                </div>
              )}
              <button
                className="ws-hunk-head"
                aria-expanded={!fold}
                title={`${hunk.header}\n${fold ? '展开此块' : '折叠此块'}`}
                onClick={() =>
                  setFolded((prev) => {
                    const next = new Set(prev)
                    if (fold) next.delete(h)
                    else next.add(h)
                    return next
                  })
                }
              >
                <ChevronDown aria-hidden="true" />
                {hunk.section ? (
                  <span className="ws-clip ws-section">{hunk.section}</span>
                ) : (
                  <span className="ws-section-none">第 {hunk.newStart} 行</span>
                )}
                <code>{hunk.header}</code>
              </button>
              {!fold &&
                (split
                  ? splitRows(hunk.lines).map(({ left, right }, r) => (
                      <div className="ws-srow" key={r}>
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
                      <div className={lineClass(line, lines[i], picked(h, i))} key={i}>
                        {gutter(h, i, line.old, '旧')}
                        {gutter(h, i, line.new, '新')}
                        {sign(line)}
                        <Code text={line.text} d={lines[i]} />
                      </div>
                    )))}
            </div>
          )
        })}
      </div>
      <span className="ws-fade" data-side="left" aria-hidden="true" />
      <span className="ws-fade" data-side="right" aria-hidden="true" />
    </div>
  )
}

/**
 * Change map along the right edge of the scrolling area: one tick per run of added or removed
 * lines and a thumb for the visible part. Clicking jumps there.
 */
function Overview({ root, flow, parsed, layout }: { root: HTMLElement | null; flow: boolean; parsed: ParsedDiff; layout: string }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [marks, setMarks] = useState<{ top: number; height: number; kind: string }[]>([])
  const [view, setView] = useState<{ top: number; height: number }>()
  const scrollerOf = (el: HTMLElement) =>
    (flow ? el.closest<HTMLElement>('.ws-flow') : el.querySelector<HTMLElement>('.ws-code')) ?? null
  useLayoutEffect(() => {
    if (!root) return
    const scroller = scrollerOf(root)
    const target = flow
      ? root.closest('.ws-detail')?.querySelector<HTMLElement>(':scope > .ws-overview-slot')
      : root.querySelector<HTMLElement>('.ws-overview-slot')
    setSlot(target ?? null)
    if (!scroller) return setMarks([])
    const measure = () => {
      const total = scroller.scrollHeight
      const base = scroller.getBoundingClientRect().top - scroller.scrollTop
      const runs: { top: number; height: number; kind: string }[] = []
      const rows = scroller.querySelectorAll<HTMLElement>(
        '.ws-line:not(.ws-half):is(.ws-add, .ws-del), .ws-srow:has(> .ws-add, > .ws-del)',
      )
      for (const el of rows) {
        const r = el.getBoundingClientRect()
        const top = (r.top - base) / total
        const height = r.height / total
        const add = el.matches('.ws-add, :has(> .ws-add)')
        const del = el.matches('.ws-del, :has(> .ws-del)')
        const kind = add && del ? 'mod' : add ? 'add' : 'del'
        const last = runs.at(-1)
        if (last && last.kind === kind && Math.abs(last.top + last.height - top) < 0.002) last.height = top + height - last.top
        else runs.push({ top, height, kind })
      }
      setMarks(runs.slice(0, 600))
      setView(
        scroller.scrollHeight > scroller.clientHeight
          ? { top: scroller.scrollTop / total, height: scroller.clientHeight / total }
          : undefined,
      )
    }
    measure()
    // Folding a hunk or collapsing the commit text moves everything below it.
    const observer = new ResizeObserver(measure)
    for (const el of [scroller, root, ...scroller.children]) observer.observe(el)
    const onScroll = () =>
      setView(
        scroller.scrollHeight > scroller.clientHeight
          ? { top: scroller.scrollTop / scroller.scrollHeight, height: scroller.clientHeight / scroller.scrollHeight }
          : undefined,
      )
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [root, flow, parsed, layout])
  if (!slot || !view || !marks.length) return null
  return createPortal(
    <div
      className="ws-overview"
      aria-hidden="true"
      title="差异概览：单击跳转"
      onClick={(e) => {
        const scroller = root && scrollerOf(root)
        if (!scroller) return
        const r = e.currentTarget.getBoundingClientRect()
        const fraction = (e.clientY - r.top) / r.height
        scroller.scrollTo({ top: fraction * scroller.scrollHeight - scroller.clientHeight / 2 })
      }}
    >
      {marks.map((m, i) => (
        <i key={i} data-kind={m.kind} style={{ top: `${m.top * 100}%`, height: `max(2px, ${m.height * 100}%)` }} />
      ))}
      <b style={{ top: `${view.top * 100}%`, height: `${view.height * 100}%` }} />
    </div>,
    slot,
  )
}

const mimes: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
}

/** Before/after preview for images, which have no useful text diff. */
function ImagePreview(props: { id: string; status: Status; path: string; oldPath?: string; side: Side; hash?: string }) {
  const { id, status, path, oldPath, side, hash } = props
  const { data, message } = useRead(id, status, { op: 'blob', path, oldPath, side, hash })
  const mime = mimes[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]
  const [sizes, setSizes] = useState<Record<string, string>>({})
  if (message || !data || !mime) return message
  const panes = [
    ['before', '之前', data.before],
    ['after', '之后', data.after],
  ] as const
  return (
    <div className="ws-preview">
      {panes.map(([key, label, base64]) => (
        <figure key={key} data-side={key}>
          <figcaption>
            {label}
            {sizes[key] && <small>{sizes[key]}</small>}
          </figcaption>
          {base64 ? (
            <img
              alt={`${label}：${path}`}
              src={`data:${mime};base64,${base64}`}
              onLoad={(e) => {
                const img = e.currentTarget
                setSizes((s) => ({ ...s, [key]: `${img.naturalWidth}×${img.naturalHeight}` }))
              }}
            />
          ) : (
            <span className="ws-preview-none">{key === 'before' ? '新文件' : '已删除或过大'}</span>
          )}
        </figure>
      ))}
    </div>
  )
}

type Side = 'work' | 'index' | 'commit'
const FULL = 100000

export function WorkspaceDiff({
  id,
  status,
  path,
  oldPath,
  side,
  hash,
  menu,
  flow = false,
}: {
  id: string
  status: Status
  path: string
  oldPath?: string
  side: Side
  hash?: string
  menu: Menu
  /** Inside a page that scrolls as a whole (commit detail) rather than in its own pane. */
  flow?: boolean
}) {
  const ui = useContext(Ui)!
  const { wrap, split } = ui.prefs
  const [space, setSpace] = useState(false)
  const [extra, setExtra] = useState({ path: '', context: 3 })
  const context = extra.path === path ? extra.context : 3
  const [selection, select] = useState<Selection & { path: string }>()
  const command = {
    op: 'diff' as const,
    path,
    side,
    hash,
    ...(context !== 3 && { context }),
    ...(space && { ignoreSpace: true }),
  }
  const { data, message } = useRead(id, status, command, 'code')
  const parsed = useMemo(() => (data ? parseDiff(data) : undefined), [data])
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const image = fileKind(path) === 'image' && !!parsed?.binary
  const expand = (more: number) =>
    setExtra({ path, context: more === Infinity ? FULL : Math.min(FULL, context + more) })
  const current = selection?.path === path ? selection : undefined
  const picked = current && parsed?.hunks[current.hunk]?.lines.slice(current.from, current.to + 1)
  const actions: Option[] = [
    [`${split ? '统一视图' : '并排视图'}`, () => ui.save({ split: !split })],
    [`${wrap ? '关闭' : '开启'}自动换行`, () => ui.save({ wrap: !wrap })],
    [`${space ? '显示' : '忽略'}空白变化`, () => setSpace(!space)],
    ...(context < FULL ? ([['显示完整文件', () => expand(Infinity)]] as Option[]) : []),
    ...(context !== 3 ? ([['恢复默认上下文', () => setExtra({ path, context: 3 })]] as Option[]) : []),
    ['复制相对路径', () => ui.copy(path)],
    ['复制文件名', () => ui.copy(splitPath(path)[1])],
    ...(side !== 'commit' ? ([['在资源管理器中显示', () => ui.reveal(path)]] as Option[]) : []),
  ]
  return (
    <section className="ws-diff" data-flow={flow || undefined} ref={setRoot}>
      <div className="ws-bar" onContextMenu={(e) => menu(e, actions)}>
        <FileIcon path={path} />
        <PathLabel path={path} oldPath={oldPath} />
        {parsed && !parsed.binary && <Stat added={parsed.added} removed={parsed.removed} />}
        <span className="chip" data-side={side}>
          {side === 'index' ? '已暂存' : side === 'work' ? '未暂存' : hash?.slice(0, 8)}
        </span>
        {picked && (
          <button
            className="ws-tool ws-copy-lines"
            title="复制选中的行（Esc 取消选择）"
            onClick={() => ui.copy(picked.map((l) => l.text).join('\n'))}
          >
            <Copy aria-hidden="true" />
            复制 {picked.length} 行
          </button>
        )}
        <span className="ws-diff-tools">
          <button
            className="ws-tool"
            aria-pressed={space}
            title={space ? '显示空白变化' : '忽略空白变化'}
            aria-label="忽略空白变化"
            onClick={() => setSpace(!space)}
          >
            <Pilcrow />
          </button>
          <button
            className="ws-tool"
            aria-pressed={wrap || split}
            disabled={split}
            title={split ? '并排视图总是自动换行' : wrap ? '关闭自动换行' : '自动换行'}
            aria-label="自动换行"
            onClick={() => ui.save({ wrap: !wrap })}
          >
            <WrapText />
          </button>
          <button
            className="ws-tool"
            aria-pressed={split}
            title={split ? '切换为统一视图' : '切换为并排视图'}
            aria-label="并排视图"
            onClick={() => ui.save({ split: !split })}
          >
            {split ? <Columns2 /> : <Rows3 />}
          </button>
          {context !== 3 && (
            <button className="ws-tool" title="恢复默认上下文" aria-label="恢复默认上下文" onClick={() => setExtra({ path, context: 3 })}>
              <FoldVertical />
            </button>
          )}
        </span>
        <button className="ws-tool" title="更多操作" aria-label="差异更多操作" onClick={(e) => menu(e, actions)}>
          <Ellipsis />
        </button>
      </div>
      <div className="ws-diff-body">
        {message ||
          (parsed ? (
            image ? (
              <ImagePreview id={id} status={status} path={path} oldPath={oldPath} side={side} hash={hash} />
            ) : (
              <Fragment key={JSON.stringify([side, path, hash])}>
                {!!parsed.notes.length && (
                  <div className="ws-notes">
                    {parsed.notes.map((n) => (
                      <span key={n} className="chip">
                        {n}
                      </span>
                    ))}
                  </div>
                )}
                <DiffBody
                  parsed={parsed}
                  path={path}
                  wrap={wrap}
                  split={split}
                  flow={flow}
                  expand={context < FULL ? expand : undefined}
                  selection={current}
                  select={(s) => select(s && { ...s, path })}
                />
              </Fragment>
            )
          ) : null)}
        {!flow && <div className="ws-overview-slot" />}
        {parsed && !image && <Overview root={root} flow={flow} parsed={parsed} layout={`${wrap}${split}`} />}
      </div>
    </section>
  )
}
