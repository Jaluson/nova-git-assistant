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
  Minus,
  Plus,
  Undo2,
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
import type { Command, Commit, Output, Result, Status } from '../../shared/ipc'
import { changeMarks, parseDiff, splitRows, type DiffLine, type Hunk, type Mark, type ParsedDiff } from './diffParse'
import { fileKind, splitPath, type FileKind } from './format'
import { highlight, langOf, type State as LexState, type Token } from './highlight'
import { changedRanges, pairLines, whitespaceOnly, type Range } from './wordDiff'
import { Skeleton, Ui, type Option } from './components'
import { T, useTx } from './i18n'
import { HOLD_MS, recentCache, useHeld } from './held'
import { reducedMotion } from './motion'
import type { PatchMode } from '../../shared/patch'

type ReadCommand = Extract<Command, { op: keyof Output }>
export type Menu = (event: MouseEvent<HTMLElement>, actions: Option[]) => void

/** What can change how the history looks: HEAD, refs and remotes. A rewritten status object with the same values is not a change. */
export function refsKey(status: Status) {
  // A branch's tip date changes with each new commit on it, even one without an upstream.
  return JSON.stringify([
    status.head,
    status.branch,
    status.upstream,
    status.branches.map((b) => [b.name, b.upstream, b.ahead, b.behind, b.date]),
    status.tags,
    status.remotes,
  ])
}

/** Reads of commits never change, so they are kept (most recent 80) and shown again without a request. */
const memory = recentCache<unknown>(80)
const memoryKeyOf = (id: string, command: string) => id + '\0' + command
const immutable = (c: ReadCommand) =>
  c.op === 'detail' || c.op === 'commitInfo' || ((c.op === 'diff' || c.op === 'blob') && c.side === 'commit')
/** Reads of commits under way, so that one read ahead of its view is not started again by that view. */
const underWay = new Map<string, Promise<unknown>>()
/** Reads something about a commit into the memory; `command` is the JSON of the command. */
function readFixed(id: string, command: string): Promise<unknown> {
  const key = memoryKeyOf(id, command)
  if (memory.has(key)) return Promise.resolve(memory.get(key))
  const running = underWay.get(key)
  if (running) return running
  const read = window.nova
    .run(id, JSON.parse(command) as ReadCommand)
    .then((data) => {
      memory.set(key, data)
      return data as unknown
    })
    .finally(() => underWay.delete(key))
  underWay.set(key, read)
  return read
}
/**
 * The last answers of the reads that a whole view waits for. When such a view opens again (another repository was shown
 * in between, or a search is undone) it starts from the last answer, marked stale, while a new one is read.
 */
const recent = recentCache<{ dep: unknown; data: unknown }>(12)

/** The JSON of the commands the commit detail reads first; reading ahead must ask for exactly the same. */
const detailOf = (hash: string) => JSON.stringify({ op: 'detail', hash })
const diffOf = (path: string, side: Side, hash?: string) => ({ op: 'diff' as const, path, side, hash })
/** The first diff the detail of a commit shows, when its detail is known. */
function firstDiff(id: string, hash: string) {
  const detail = memory.get(memoryKeyOf(id, detailOf(hash))) as Output['detail'] | undefined
  return detail && (detail.files.length ? JSON.stringify(diffOf(detail.files[0].path, 'commit', hash)) : '')
}
function isRead(id: string, hash: string) {
  const diff = firstDiff(id, hash)
  return diff !== undefined && (!diff || memory.has(memoryKeyOf(id, diff)))
}
/**
 * The commit whose detail to show: `commit` once its detail and first diff are read (or HOLD_MS went by), until then the
 * one before it. The detail then changes in one step instead of filling up piece by piece.
 */
export function useReadyCommit(id: string, commit: Commit | undefined): Commit | undefined {
  const [shown, show] = useState(commit)
  const hash = commit?.hash
  useEffect(() => {
    if (!commit) return
    let active = true
    const done = () => active && show(commit)
    const timer = setTimeout(done, HOLD_MS)
    readFixed(id, detailOf(commit.hash))
      .then(() => {
        const diff = firstDiff(id, commit.hash)
        // A pick that was passed over already needs no diff.
        return active && diff ? readFixed(id, diff) : undefined
      })
      .then(done, done)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, hash])
  if (!commit || !shown || shown.hash === hash) return commit
  if (!isRead(id, commit.hash)) return shown
  show(commit)
  return commit
}

/**
 * Loads a read-only Git command for the current status. A result is only shown for the
 * request that produced it, so a slow older answer never replaces a newer selection.
 * Commit reads do not depend on the status at all; history depends only on refs.
 */
export function useRead<C extends ReadCommand>(
  id: string,
  status: Status,
  command: C,
  skeleton: 'text' | 'rows' | 'code' = 'text',
) {
  const key = JSON.stringify(command)
  const fixed = immutable(command)
  // History, the overview, merge candidates and a commit's tags depend only on refs and HEAD, not on the rest of the status (changes, stashes...).
  const byRefs = command.op === 'history' || command.op === 'mergeCandidates' || command.op === 'tagInfo' || command.op === 'insights'
  const refs = useMemo(() => (byRefs ? refsKey(status) : ''), [byRefs, status])
  const dep: unknown = fixed ? '' : byRefs ? refs : status
  /** Reads a view starts from when it opens again; see `recent`. */
  const opens = (command.op === 'history' && !command.skip) || command.op === 'insights'
  const memoryKey = memoryKeyOf(id, key)
  const [attempt, retry] = useState(0)
  const [result, set] = useState<{
    key: string
    dep: unknown
    attempt: number
    data?: Result<C>
    error?: string
  }>()
  useEffect(() => {
    if (fixed && memory.has(memoryKey) && attempt === 0) return
    // Effects run again when a kept view comes back; an answer for the same refs still holds.
    if (byRefs && result && !result.error && result.key === memoryKey && result.dep === dep && result.attempt === attempt) return
    let active = true
    const request = { key: memoryKey, dep, attempt }
    const read = fixed ? (readFixed(id, key) as Promise<Result<C>>) : window.nova.run(id, JSON.parse(key) as C)
    read.then(
      (data) => {
        if (opens && active) recent.set(memoryKey, { dep, data })
        if (active) set({ ...request, data })
      },
      (error) => {
        if (active) set({ ...request, error: String(error) })
      },
    )
    return () => {
      active = false
    }
  }, [id, key, dep, attempt])
  /** An answer from before this view asked: always right for a commit, maybe out of date for a view that opens. */
  const kept =
    attempt !== 0 ? undefined : fixed ? (memory.has(memoryKey) ? { dep, data: memory.get(memoryKey) } : undefined) : opens ? recent.get(memoryKey) : undefined
  // The old answer stays up while a newer read for the same request is under way.
  const current =
    result?.key === memoryKey && result.attempt === attempt
      ? result
      : kept && { dep: kept.dep, data: kept.data as Result<C>, error: undefined }
  const message = !current ? (
    <Skeleton kind={skeleton} lines={skeleton === 'text' ? 3 : 8} />
  ) : current.error ? (
    <div className="ws-note ws-error selectable" role="alert">
      <TriangleAlert aria-hidden="true" />
      <span>{current.error.replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/, '')}</span>
      <button className="secondary" onClick={() => retry((n) => n + 1)}>
        <RotateCw aria-hidden="true" />
        <T>重试</T>
      </button>
    </div>
  ) : null
  // `stale`: the answer shown was read before the latest status (a newer read is under way).
  // `loading`: there is no answer to this request yet, not even an older one.
  return { data: current?.data, message, failed: !!current?.error, stale: !!current && current.dep !== dep, loading: !current }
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
export function PathLabel({ path, oldPath, bare }: { path: string; oldPath?: string; bare?: boolean }) {
  const [dir, name] = splitPath(path)
  return (
    <span className="ws-path" title={oldPath ? `${oldPath} → ${path}` : path}>
      <span className="ws-name">{name}</span>
      {oldPath && <span className="ws-dir">← {oldPath}</span>}
      {dir && !bare && <span className="ws-dir">{dir.slice(0, -1)}</span>}
    </span>
  )
}

export function Stat({ added, removed }: { added: number; removed: number }) {
  const t = useTx()
  if (added < 0)
    return (
      <span className="stat muted">
        <T>二进制</T>
      </span>
    )
  return (
    <span className="stat" aria-label={t('新增 {added} 行，删除 {removed} 行', { added, removed })}>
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

/** Past this many diff lines, syntax colors and in-line word marks are skipped to keep the page responsive. */
export const BIG_DIFF = 4000
const countLines = (hunks: Hunk[]) => hunks.reduce((n, h) => n + h.lines.length, 0)

function decorate(hunks: Hunk[], path: string): Decorated[][] {
  if (countLines(hunks) > BIG_DIFF) return hunks.map((h) => h.lines.map((l) => ({ tokens: [{ text: l.text }] })))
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
const changeOf = (line: DiffLine) => (line.kind === 'add' || line.kind === 'del' ? line.kind : undefined)

/** What a line-level operation needs from the diff on screen. */
export type Patcher = {
  side: 'work' | 'index'
  busy: boolean
  run: (mode: PatchMode, hunk: number, from: number, to: number, header: string) => void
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
  const decorated = useMemo(() => decorate(parsed.hunks, path), [parsed, path])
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
      target?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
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
      title={
        n === undefined
          ? undefined
          : t(label === '新' ? '新行 {n} · 单击选中，Shift+单击扩展选区' : '旧行 {n} · 单击选中，Shift+单击扩展选区', { n })
      }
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
        <strong>
          <T>二进制文件</T>
        </strong>
        <span>
          <T>无法以文本显示差异，请在本地程序中查看。</T>
        </span>
      </div>
    )
  if (!parsed.hunks.length)
    return (
      <div className="ws-empty">
        <FileText aria-hidden="true" />
        <strong>
          <T>没有内容差异</T>
        </strong>
        <span>
          {parsed.notes.length ? (
            <T>只有文件属性发生了变化。</T>
          ) : (
            <T>文件为空或内容未变化，或仅有被忽略的空白变化。</T>
          )}
        </span>
      </div>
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
                  <span>
                    <T vars={{ count: hunk.hidden }}>{'⋯ 隐藏了 {count} 行未改动的内容'}</T>
                  </span>
                  {expand && (
                    <>
                      <button title={t('每处多显示 20 行')} onClick={() => expand(20)}>
                        <UnfoldVertical aria-hidden="true" />
                        <T>每处多显示 20 行</T>
                      </button>
                      <button title={t('显示完整文件')} onClick={() => expand(Infinity)}>
                        <T>显示完整文件</T>
                      </button>
                    </>
                  )}
                </div>
              )}
              <div className="ws-hunk-bar">
                <button
                  className="ws-hunk-head"
                  aria-expanded={!fold}
                  title={`${hunk.header}\n${fold ? t('展开此块') : t('折叠此块')}`}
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
                      title={patcher.side === 'work' ? t('暂存此块') : t('取消暂存此块')}
                      onClick={() =>
                        patcher.run(patcher.side === 'work' ? 'stage' : 'unstage', h, 0, hunk.lines.length - 1, hunk.header)
                      }
                    >
                      {patcher.side === 'work' ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
                      {patcher.side === 'work' ? <T>暂存此块</T> : <T>取消暂存此块</T>}
                    </button>
                    {patcher.side === 'work' && (
                      <button
                        className="danger"
                        disabled={patcher.busy}
                        title={t('丢弃此块的未暂存修改')}
                        onClick={() => patcher.run('discard', h, 0, hunk.lines.length - 1, hunk.header)}
                      >
                        <Undo2 aria-hidden="true" />
                        <T>丢弃此块</T>
                      </button>
                    )}
                  </span>
                )}
              </div>
              <div className="ws-hunk-fold" data-folded={fold || undefined}>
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
 * Change map along the right edge of the scrolling area: one tick per run of added or removed
 * lines and a thumb for the visible part. Clicking jumps there.
 */
function Overview({ root, flow, marks, layout }: { root: HTMLElement | null; flow: boolean; marks: Mark[]; layout: string }) {
  const t = useTx()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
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
    if (!scroller) return setView(undefined)
    const measure = () =>
      setView(
        scroller.scrollHeight > scroller.clientHeight
          ? { top: scroller.scrollTop / scroller.scrollHeight, height: scroller.clientHeight / scroller.scrollHeight }
          : undefined,
      )
    measure()
    // Folding a hunk or collapsing the commit text changes the scroll height.
    const observer = new ResizeObserver(measure)
    for (const el of [scroller, root, ...scroller.children]) observer.observe(el)
    scroller.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [root, flow, marks, layout])
  if (!slot || !view || !marks.length) return null
  const shown = marks.length > 600 ? marks.filter((_, i) => i % Math.ceil(marks.length / 600) === 0) : marks
  return createPortal(
    <div
      className="ws-overview"
      aria-hidden="true"
      title={t('差异概览：单击跳转')}
      onClick={(e) => {
        const scroller = root && scrollerOf(root)
        if (!scroller) return
        const r = e.currentTarget.getBoundingClientRect()
        const fraction = (e.clientY - r.top) / r.height
        scroller.scrollTo({ top: fraction * scroller.scrollHeight - scroller.clientHeight / 2 })
      }}
    >
      {shown.map((m, i) => (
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

/** Before/after preview for images, which have no useful text diff: side by side, a swipe slider or an onion skin. */
function ImagePreview(props: { id: string; status: Status; path: string; oldPath?: string; side: Side; hash?: string }) {
  const t = useTx()
  const { id, status, path, oldPath, side, hash } = props
  const { data, message } = useRead(id, status, { op: 'blob', path, oldPath, side, hash })
  const mime = mimes[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]
  const [sizes, setSizes] = useState<Record<string, string>>({})
  const [mode, setMode] = useState<'side' | 'swipe' | 'onion'>('side')
  const [amount, setAmount] = useState(50)
  if (message || !data || !mime) return message
  const src = (base64: string) => `data:${mime};base64,${base64}`
  const both = !!data.before && !!data.after
  const panes = [
    ['before', '之前', data.before],
    ['after', '之后', data.after],
  ] as const
  const size = (key: string) => (e: { currentTarget: HTMLImageElement }) => {
    const img = e.currentTarget
    setSizes((s) => ({ ...s, [key]: `${img.naturalWidth}×${img.naturalHeight}` }))
  }
  return (
    <div className="ws-preview-wrap">
      {both && (
        <div className="ws-preview-modes" role="group" aria-label={t('对比方式')}>
          {(
            [
              ['side', '并排'],
              ['swipe', '滑动'],
              ['onion', '叠加'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>
              <T>{label}</T>
            </button>
          ))}
          {mode !== 'side' && (
            <input
              type="range"
              min={0}
              max={100}
              value={amount}
              aria-label={mode === 'swipe' ? t('滑动位置') : t('叠加透明度')}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          )}
        </div>
      )}
      {both && mode !== 'side' ? (
        <div className="ws-preview-stack" data-mode={mode} style={{ '--amount': amount + '%' } as React.CSSProperties}>
          <img className="back" alt={t('{label}：{path}', { label: '之前', path })} src={src(data.before!)} />
          <img className="front" alt={t('{label}：{path}', { label: '之后', path })} src={src(data.after!)} />
        </div>
      ) : (
        <div className="ws-preview">
          {panes.map(([key, label, base64]) => (
            <figure key={key} data-side={key}>
              <figcaption>
                <T>{label}</T>
                {sizes[key] && <small>{sizes[key]}</small>}
              </figcaption>
              {base64 ? (
                <img alt={t('{label}：{path}', { label, path })} src={src(base64)} onLoad={size(key)} />
              ) : (
                <span className="ws-preview-none">
                  {key === 'before' ? <T>新文件</T> : <T>已删除或过大</T>}
                </span>
              )}
            </figure>
          ))}
        </div>
      )}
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
  write,
  busy = false,
  range,
}: {
  id: string
  status: Status
  path: string
  oldPath?: string
  side: Side
  /** Shows the change of this file between two branches (from where they split) instead. */
  range?: { base: string; head: string }
  hash?: string
  menu: Menu
  /** Inside a page that scrolls as a whole (commit detail) rather than in its own pane. */
  flow?: boolean
  /** Runs a Git write; given only where line-level staging makes sense. */
  write?: (c: Command) => Promise<string | null>
  busy?: boolean
}) {
  const t = useTx()
  const ui = useContext(Ui)!
  const { wrap, split } = ui.prefs
  const [space, setSpace] = useState(false)
  const [extra, setExtra] = useState({ path: '', context: 3 })
  const context = extra.path === path ? extra.context : 3
  /** What the diff is of; a selection and the scroll place belong to one of these. */
  const place = JSON.stringify([side, path, hash, range])
  const [selection, select] = useState<Selection & { place: string }>()
  const options = { ...(context !== 3 && { context }), ...(space && { ignoreSpace: true }) }
  const command = range
    ? { op: 'compareDiff' as const, ...range, path, ...options }
    : { ...diffOf(path, side, hash), ...options }
  const { data, message, loading } = useRead(id, status, command as Extract<Command, { op: 'diff' }>, 'code')
  const parsed = useMemo(() => (data ? parseDiff(data) : undefined), [data])
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const big = !!parsed && countLines(parsed.hunks) > BIG_DIFF
  const image = !range && fileKind(path) === 'image' && !!parsed?.binary
  const expand = (more: number) =>
    setExtra({ path, context: more === Infinity ? FULL : Math.min(FULL, context + more) })
  const current = selection?.place === place ? selection : undefined
  const picked = current && parsed?.hunks[current.hunk]?.lines.slice(current.from, current.to + 1)
  // Line and hunk operations need the plain 3-line diff the main process regenerates, and a file that exists on both sides.
  const patchable =
    !!write &&
    side !== 'commit' &&
    context === 3 &&
    !space &&
    !!parsed &&
    !parsed.binary &&
    !parsed.notes.some((n) => /^(新文件|已删除|重命名|复制)/.test(n.text)) &&
    !oldPath &&
    !status.changes.find((c) => c.path === path)?.conflict
  const patcher: Patcher | undefined = patchable
    ? {
        side: side as 'work' | 'index',
        busy,
        run: (mode, hunk, from, to, header) => {
          select(undefined)
          void write!({ op: 'patch', path, mode, hunk, from, to, header })
        },
      }
    : undefined
  const pickedChange = current && picked?.some((l) => l.kind === 'add' || l.kind === 'del')
  const actions: Option[] = [
    [split ? '统一视图' : '并排视图', () => ui.save({ split: !split })],
    [wrap ? '关闭自动换行' : '开启自动换行', () => ui.save({ wrap: !wrap })],
    [space ? '显示空白变化' : '忽略空白变化', () => setSpace(!space)],
    ...(context < FULL ? ([['显示完整文件', () => expand(Infinity)]] as Option[]) : []),
    ...(context !== 3 ? ([['恢复默认上下文', () => setExtra({ path, context: 3 })]] as Option[]) : []),
    ['复制相对路径', () => ui.copy(path)],
    ['复制文件名', () => ui.copy(splitPath(path)[1])],
    ...(side !== 'commit'
      ? ([
          ['在外部编辑器中打开', () => ui.edit(path)],
          ['在资源管理器中显示', () => ui.reveal(path)],
        ] as Option[])
      : []),
  ]
  const content: ReactNode =
    message ||
      (parsed ? (
        image ? (
          // Keyed like the text diff: another image starts over instead of taking on the state of the one before.
          <ImagePreview
            key={place}
            id={id}
            status={status}
            path={path}
            oldPath={oldPath}
            side={side}
            hash={hash}
          />
        ) : (
          <Fragment key={place}>
            {(!!parsed.notes.length || big) && (
              <div className="ws-notes">
                {big && (
                  <span className="chip" title={t('差异超过 4000 行，为保持流畅已关闭语法高亮和行内差异')}>
                    <T>大文件：已简化显示</T>
                  </span>
                )}
                {parsed.notes.map((n) => (
                  <span key={n.text + JSON.stringify(n.vars ?? {})} className="chip">
                    <T vars={n.vars}>{n.text}</T>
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
              select={(s) => select(s && { ...s, place })}
              patcher={patcher}
              root={root}
            />
          </Fragment>
        )
      ) : null)
  // The diff before this one stays until this one is read. It is inert: its lines are not those of the file named above it.
  const {
    value: { content: body, parsed: counted },
    held,
    late,
  } = useHeld({ content, parsed }, loading)
  return (
    <section className="ws-diff" data-flow={flow || undefined} ref={setRoot}>
      <div className="ws-bar" onContextMenu={(e) => menu(e, actions)}>
        <FileIcon path={path} />
        <PathLabel path={path} oldPath={oldPath} />
        {counted && !counted.binary && <Stat added={counted.added} removed={counted.removed} />}
        <span className="chip" data-side={side}>
          {range ? (
            `${range.base}...${range.head}`
          ) : side === 'index' ? (
            <T>已暂存</T>
          ) : side === 'work' ? (
            <T>未暂存</T>
          ) : (
            hash?.slice(0, 8)
          )}
        </span>
        {pickedChange && patcher && !split && (
          <span className="ws-line-actions">
            <button
              disabled={busy}
              onClick={() =>
                patcher.run(
                  side === 'work' ? 'stage' : 'unstage',
                  current.hunk,
                  current.from,
                  current.to,
                  parsed!.hunks[current.hunk].header,
                )
              }
            >
              {side === 'work' ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
              {side === 'work' ? <T>暂存选中行</T> : <T>取消暂存选中行</T>}
            </button>
            {side === 'work' && (
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  patcher.run('discard', current.hunk, current.from, current.to, parsed!.hunks[current.hunk].header)
                }
              >
                <Undo2 aria-hidden="true" />
                <T>丢弃选中行</T>
              </button>
            )}
          </span>
        )}
        {picked && (
          <button
            className="ws-tool ws-copy-lines"
            title={t('复制选中的行（Esc 取消选择）')}
            onClick={() => ui.copy(picked.map((l) => l.text).join('\n'))}
          >
            <Copy aria-hidden="true" />
            <T vars={{ count: picked.length }}>{'复制 {count} 行'}</T>
          </button>
        )}
        <span className="ws-diff-tools">
          <button
            className="ws-tool"
            aria-pressed={space}
            title={space ? t('显示空白变化') : t('忽略空白变化')}
            aria-label={t('忽略空白变化')}
            onClick={() => setSpace(!space)}
          >
            <Pilcrow />
          </button>
          <button
            className="ws-tool"
            aria-pressed={wrap || split}
            disabled={split}
            title={split ? t('并排视图总是自动换行') : wrap ? t('关闭自动换行') : t('自动换行')}
            aria-label={t('自动换行')}
            onClick={() => ui.save({ wrap: !wrap })}
          >
            <WrapText />
          </button>
          <button
            className="ws-tool"
            aria-pressed={split}
            title={split ? t('切换为统一视图') : t('切换为并排视图')}
            aria-label={t('并排视图')}
            onClick={() => ui.save({ split: !split })}
          >
            {split ? <Columns2 /> : <Rows3 />}
          </button>
          {context !== 3 && (
            <button
              className="ws-tool"
              title={t('恢复默认上下文')}
              aria-label={t('恢复默认上下文')}
              onClick={() => setExtra({ path, context: 3 })}
            >
              <FoldVertical />
            </button>
          )}
        </span>
        <button className="ws-tool" title={t('更多操作')} aria-label={t('差异更多操作')} onClick={(e) => menu(e, actions)}>
          <Ellipsis />
        </button>
      </div>
      <div className="ws-diff-body" inert={held || undefined} data-late={late || undefined}>
        {body}
        {!flow && <div className="ws-overview-slot" />}
      </div>
    </section>
  )
}
