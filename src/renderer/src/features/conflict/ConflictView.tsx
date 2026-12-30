import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useMorph } from '@/motion/morph'
import { IconCheck, IconChevronDown, IconChevronUp, IconClose, IconFileDiff, IconMore, IconPencil, IconSort, IconSparkle, IconTrash, IconTurnBack, IconWarn } from '@/icons'
import type { Command, Conflict, Status } from '@shared/ipc'
import { sideName } from '@shared/sides'
import { T, useTx } from '@/lib/i18n'
import { splitPath } from '@/lib/format'
import { usePersisted } from '@/lib/persist'
import { single } from '@/lib/press'
import { highlight, langOf, type State, type Token } from '@/lib/highlight'
import { better, useSyntax } from '@/lib/syntax'
import { keyLabel } from '@/lib/shortcuts'
import { scrollBehavior } from '@/motion/timing'
import type { Option } from '@/ui/Menu'
import { lbl } from '@/ui/label'
import { tip } from '@/ui/Tooltip'
import type { Menu } from '@/git/context'
import { Ui } from '@/git/services'
import { useRead } from '@/git/useRead'
import { AiPanel } from '@/git/AiPanel'
import { liveMerge } from '@/git/partial'
import { FileIcon } from '@/git/FileIcon'
import { PathLabel } from '@/git/PathLabel'
import {
  blocksOf,
  blockText,
  type Choice,
  type Draft,
  editable,
  emptyDraft,
  hasMarkers,
  isDirty,
  linesOf,
  nextOpen,
  remaining,
  resolved,
  type Side,
  swap,
  toggle,
  withEol,
} from './model'
import { CodeEditor } from './CodeEditor'

type TextConflict = Extract<Conflict, { kind: 'text' }>
type Saved = {
  /** The conflict the draft belongs to; another merge of the same file starts afresh. */
  key: string
  draft: Draft
  /** The state of the file on disk for which the user said how to go on. */
  agreed?: string
}
/** Unsaved choices per repository and file, so looking at another file does not lose them. */
const drafts = new Map<string, Saved>()
function keep(id: string, saved: Saved) {
  drafts.delete(id)
  if (isDirty(saved.draft) || saved.agreed) drafts.set(id, saved)
  if (drafts.size > 50) drafts.delete(drafts.keys().next().value!)
}

/** Agreed text longer than this is folded to a few lines next to the conflicts. */
const FOLD = 9
const CONTEXT = 3
/** Lines shown at once of one stretch; more on request, so a huge block does not stall the page. */
const MANY = 500

const Lines = memo(function Lines({
  text,
  start,
  path,
  coloured,
  offset = 0,
}: {
  text: string
  start?: number
  path: string
  /** The full colouring of a file these lines are part of, and the line of it they start at. */
  coloured?: Token[][]
  offset?: number
}) {
  const [all, setAll] = useState(false)
  const lines = useMemo(() => linesOf(text), [text])
  const shown = all ? lines : lines.slice(0, MANY)
  const simple = useMemo(() => {
    let state: State = ''
    return shown.map((line): Token[] => {
      const lexed = highlight(line, langOf(path), state)
      state = lexed.state
      return lexed.tokens
    })
  }, [lines, all, path])
  return (
    <>
      {shown.map((line, i) => (
        <div className="cf-line" key={i}>
          {start !== undefined && <i>{start + i}</i>}
          <code>
            {line
              ? better(line, simple[i], coloured?.[offset + i]).map((tk, n) =>
                  tk.cls ? (
                    <span key={n} className={'tk-' + tk.cls}>
                      {tk.text}
                    </span>
                  ) : (
                    tk.text
                  ),
                )
              : ' '}
          </code>
        </div>
      ))}
      {lines.length > shown.length && (
        <button className="cf-more" onClick={() => setAll(true)}>
          <T vars={{ count: lines.length - shown.length }}>{'显示其余 {count} 行'}</T>
        </button>
      )}
    </>
  )
})

/** Text both sides agree on: whole when short, else folded around the neighbouring conflicts. */
const Same = memo(function Same({
  text,
  starts,
  first,
  last,
  path,
  coloured,
  offsets,
}: {
  /** For each column, the full colouring of its file and the line of it this text starts at. */
  coloured: (Token[][] | undefined)[]
  offsets: number[]
  text: string
  starts?: number[]
  first: boolean
  last: boolean
  path: string
}) {
  const [open, setOpen] = useState(false)
  const lines = useMemo(() => linesOf(text), [text])
  const columns = starts ?? [undefined]
  const part = (from: number, to: number) =>
    to > from && (
      <div className="cf-row" key={from}>
        {columns.map((start, i) => (
          <div className="cf-side" key={i}>
            <Lines
              text={lines.slice(from, to).join('\n') + '\n'}
              start={start === undefined ? undefined : start + from}
              path={path}
              coloured={coloured[i]}
              offset={offsets[i] + from}
            />
          </div>
        ))}
      </div>
    )
  if (open || lines.length <= FOLD) return part(0, lines.length)
  const head = first ? 0 : CONTEXT
  const tail = last ? lines.length : lines.length - CONTEXT
  return (
    <>
      {part(0, head)}
      <button className="cf-more" onClick={() => setOpen(true)}>
        <T vars={{ count: tail - head }}>{'展开 {count} 行相同内容'}</T>
      </button>
      {part(tail, lines.length)}
    </>
  )
})

/** Settles the conflicts of one file: both versions side by side above, the result below. */
export function ConflictView({
  id,
  status,
  path,
  menu,
  write,
  busy,
  done,
}: {
  id: string
  status: Status
  path: string
  menu: Menu
  write: (c: Command) => Promise<string | null>
  busy: boolean
  /** The file was settled; the caller moves on to the next one. */
  done: () => void
}) {
  const t = useTx()
  const ui = useContext(Ui)!
  const { data, message } = useRead(id, status, { op: 'conflict', path }, 'code')
  const side = (s: Side) => {
    const { text, vars } = sideName(status.sides, s)
    return t(text, vars)
  }
  const whole = async (s: Side) => {
    if ((await write({ op: s === 'ours' ? 'resolveOurs' : 'resolveTheirs', files: [path] })) !== null) done()
  }
  const accept = async () => {
    if ((await write({ op: 'stage', files: [path] })) !== null) done()
  }
  const common: Option[] = [
    ...(data?.work ? ([['按文件现在的内容标记为已解决', () => void accept()]] as Option[]) : []),
    ['复制相对路径', () => ui.copy(path)],
    ['复制文件名', () => ui.copy(splitPath(path)[1])],
    ...(data?.work ? ([['在外部编辑器中打开', () => ui.edit(path)]] as Option[]) : []),
    ['在资源管理器中显示', () => ui.reveal(path)],
  ]
  // Another merge of the same file starts afresh: choices made for other conflicts do not fit it.
  const segments = data?.kind === 'text' ? data.segments : undefined
  const contents = useMemo(() => JSON.stringify(segments), [segments])
  if (data?.kind === 'text')
    return <Blocks {...{ id, path, menu, write, busy, done, side, whole, common, contents }} key={contents} conflict={data} />
  return (
    <section className="ws-diff cf" aria-label={t('解决冲突')}>
      <div className="ws-bar" onContextMenu={(e) => menu(e, common)}>
        <FileIcon path={path} />
        <PathLabel path={path} />
        <span className="ws-diff-tools" />
        <button className="ws-tool" {...tip(t('更多操作'))} aria-label={t('更多操作')} onClick={(e) => menu(e, common, t('更多操作'))}>
          <IconMore />
        </button>
      </div>
      <div className="ws-diff-body">
        {data ? (
          <div className="cf-whole">
            <p>
              <T>{data.reason}</T>
            </p>
            <div className="cf-whole-actions">
              {(['ours', 'theirs'] as const)
                .filter((s) => data[s] || data.ours || s === 'ours')
                .map((s) => (
                  <button key={s} className="secondary" disabled={busy} onClick={() => void whole(s)}>
                    {data[s] ? <IconCheck aria-hidden="true" /> : <IconTrash aria-hidden="true" />}
                    <span>
                      <b>{data[s] ? <T>保留这个版本</T> : <T>删除文件</T>}</b>
                      <small>{side(s)}</small>
                    </span>
                  </button>
                ))}
            </div>
            {data.work && (
              <button className="link" disabled={busy} onClick={() => void accept()}>
                <T>已在别处处理好，标记为已解决</T>
              </button>
            )}
          </div>
        ) : (
          message
        )}
      </div>
    </section>
  )
}

function Blocks({
  id,
  path,
  conflict,
  menu,
  write,
  busy,
  done,
  side,
  whole,
  common,
  contents,
}: {
  id: string
  path: string
  conflict: TextConflict
  menu: Menu
  write: (c: Command) => Promise<string | null>
  busy: boolean
  done: () => void
  side: (s: Side) => string
  whole: (s: Side) => Promise<void>
  common: Option[]
  /** The segments as text, which tell one merge of this file from another. */
  contents: string
}) {
  const morph = useMorph()
  const t = useTx()
  const { segments, eol } = conflict
  const slot = id + '\0' + path
  const [{ draft, agreed: agreedTo }, setSaved] = useState<Saved>(() => {
    const old = drafts.get(slot)
    return old?.key === contents ? old : { key: contents, draft: emptyDraft(segments) }
  })
  const update = (next: Draft, agreed = agreedTo) => {
    const value = { key: contents, draft: next, ...(agreed && { agreed }) }
    keep(slot, value)
    setSaved(value)
  }
  const [showBase, setShowBase] = usePersisted('conflict-base', false)
  const [at, setAt] = useState(0)
  const [editing, setEditing] = useState<number>()
  /** The conflict a merge was asked about. */
  const [suggesting, suggest] = useState<number>()
  const top = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const blocks = useMemo(() => blocksOf(segments), [segments])
  /** The whole file as the current branch has it, which the editor marks its changes against. */
  const mine = useMemo(() => segments.map((s) => (s.kind === 'same' ? s.text : s.ours)).join(''), [segments])
  // Edits made outside the app are never replaced before the user says so.
  const ask = conflict.edited && agreedTo !== conflict.fingerprint
  const open = remaining(draft)
  const text = useMemo(() => resolved(segments, draft, eol), [segments, draft, eol])
  /** Shows a conflict in both halves. */
  const go = (n: number, behavior: ScrollBehavior = scrollBehavior()) => {
    setAt(n)
    for (const half of [top, bottom]) half.current?.querySelector(`[data-block="${n}"]`)?.scrollIntoView({ block: 'nearest', behavior })
  }
  const step = (by: number) => go((at + by + blocks.length) % blocks.length)
  const set = (n: number, choice: Choice | undefined) => update({ choices: draft.choices.map((c, i) => (i === n ? choice : c)) })
  const pick = (n: number, s: Side) => {
    const before = draft.choices[n]
    const choice = toggle(before, s)
    setEditing(undefined)
    set(n, choice)
    setAt(n)
    // Moves on once this conflict is settled; the block just changed stays in view when the next one is near.
    if (!before && choice) {
      const next = nextOpen({ choices: draft.choices.map((c, i) => (i === n ? choice : c)) }, n)
      if (next >= 0) requestAnimationFrame(() => go(next))
    }
  }
  const all = (s: Side) => {
    setEditing(undefined)
    update({ choices: blocks.map(() => ({ take: [s] })) })
  }
  const save = async () => {
    if (text === undefined || ask) return
    if ((await write({ op: 'resolveText', path, text, fingerprint: conflict.fingerprint })) === null) return
    drafts.delete(slot)
    done()
  }
  const stepRef = useRef(step)
  stepRef.current = step
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step: by } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind === 'hunk') stepRef.current(by)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  }, [])
  // The first conflict is what the user came for, however far down it is. Coming back to this view later keeps its place.
  const arrived = useRef(false)
  useLayoutEffect(() => {
    if (arrived.current) return
    arrived.current = true
    const first = nextOpen(draft, -1)
    if (first > 0) go(first, 'auto')
  }, [])

  const options: Option[] = [
    [lbl('全部选用：{name}', { name: side('ours') }), () => all('ours')],
    [lbl('全部选用：{name}', { name: side('theirs') }), () => all('theirs')],
    ...(text !== undefined && draft.whole === undefined ? ([['直接编辑全文', () => update({ ...draft, whole: text })]] as Option[]) : []),
    [showBase ? '隐藏原始内容' : '显示原始内容', () => setShowBase(!showBase)],
    '-',
    [lbl('整个文件使用：{name}', { name: side('ours') }), () => void whole('ours')],
    [lbl('整个文件使用：{name}', { name: side('theirs') }), () => void whole('theirs')],
    '-',
    ...common,
  ]
  // Line numbers of each segment in the two versions.
  const starts = useMemo(() => {
    let [ours, theirs] = [1, 1]
    return segments.map((s) => {
      const start = [ours, theirs]
      ours += linesOf(s.kind === 'same' ? s.text : s.ours).length
      theirs += linesOf(s.kind === 'same' ? s.text : s.theirs).length
      return start
    })
  }, [segments])
  const theirs = useMemo(() => segments.map((s) => (s.kind === 'same' ? s.text : s.theirs)).join(''), [segments])
  // The result as it stands, an open conflict standing in as the current version; and where each segment starts in it.
  const result = useMemo(() => {
    const lines: string[] = []
    let n = 0
    const from = segments.map((s) => {
      const choice = s.kind === 'same' ? undefined : draft.choices[n++]
      const at = lines.length
      for (const line of linesOf(s.kind === 'same' ? s.text : choice ? blockText(s, choice, eol) : s.ours)) lines.push(line)
      return at
    })
    return { lines, from }
  }, [segments, draft.choices, eol])
  // Each version is coloured as the whole file it is: a stretch cut out of one may begin inside a string or a comment.
  const versions = useSyntax(useMemo(() => [mine, theirs], [mine, theirs]), path)
  const settled = useSyntax(useMemo(() => [result.lines.join('\n')], [result]), path)?.[0]
  let above = -1
  let below = -1
  return (
    <section className="ws-diff cf" aria-label={t('解决冲突')}>
      <div className="ws-bar" onContextMenu={(e) => menu(e, options)}>
        <FileIcon path={path} />
        <PathLabel path={path} />
        <span className="chip" role="status" data-testid="conflict-left">
          {open ? <T vars={{ count: open, total: blocks.length }}>{'还剩 {count} / {total} 处冲突'}</T> : <T>全部冲突已选定</T>}
        </span>
        <span className="ws-diff-tools tray">
          <button className="ws-tool" disabled={blocks.length < 2} {...tip(t('上一处冲突 ({keys})', { keys: keyLabel('prevHunk') }))} aria-label={t('上一处冲突')} onClick={() => step(-1)}>
            <IconChevronUp />
          </button>
          <button className="ws-tool" disabled={blocks.length < 2} {...tip(t('下一处冲突 ({keys})', { keys: keyLabel('nextHunk') }))} aria-label={t('下一处冲突')} onClick={() => step(1)}>
            <IconChevronDown />
          </button>
          <button className="ws-tool" aria-pressed={showBase} {...tip(t('显示双方改动之前的原始内容'))} aria-label={t('显示原始内容')} onClick={() => setShowBase(!showBase)}>
            <IconFileDiff />
          </button>
        </span>
        <button className="ws-tool" {...tip(t('更多操作'))} aria-label={t('更多操作')} onClick={(e) => menu(e, options, t('更多操作'))}>
          <IconMore />
        </button>
        <button className="primary cf-save" disabled={busy || text === undefined || ask} onClick={() => void save()}>
          <IconCheck aria-hidden="true" />
          <T>保存并标记为已解决</T>
        </button>
      </div>
      {ask && (
        <div ref={morph} className="cf-ask" role="alert">
          <IconWarn aria-hidden="true" />
          <span>
            <T>这个文件已经在别处改过。</T>
          </span>
          {conflict.current !== undefined && (
            <button className="secondary" onClick={() => update({ ...draft, whole: conflict.current! }, conflict.fingerprint)}>
              <T>使用现有内容</T>
            </button>
          )}
          <button className="secondary" onClick={() => update({ choices: draft.choices }, conflict.fingerprint)}>
            {isDirty(draft) ? <T>继续用这里的选择</T> : <T>重新逐处解决</T>}
          </button>
        </div>
      )}
      <div className="cf-halves">
        <div className="cf-half" ref={top} data-testid="conflict-sides">
          <div className="cf-heads">
            {(['ours', 'theirs'] as const).map((s) => (
              <div key={s} {...tip(side(s))}>
                {side(s)}
              </div>
            ))}
          </div>
          {segments.map((s, i) => {
            if (s.kind === 'same')
              return (
                <Same
                  key={i}
                  text={s.text}
                  starts={starts[i]}
                  offsets={starts[i].map((n) => n - 1)}
                  coloured={[versions?.[0], versions?.[1]]}
                  first={i === 0}
                  last={i === segments.length - 1}
                  path={path}
                />
              )
            const n = ++above
            const choice = draft.whole === undefined ? draft.choices[n] : undefined
            return (
              <div className="cf-block" key={i} data-block={n} data-current={n === at || undefined} data-open={!choice || undefined}>
                {showBase && (
                  <div className="cf-base">
                    <small>
                      <T>原始内容</T>
                    </small>
                    {s.base ? <Lines text={s.base} path={path} /> : <T>（原来没有这几行）</T>}
                  </div>
                )}
                <div className="cf-row">
                  {(['ours', 'theirs'] as const).map((v, column) => {
                    const place = choice?.take.indexOf(v) ?? -1
                    const taken = place >= 0
                    return (
                      <div className="cf-side" key={v} data-side={v} data-taken={taken || undefined}>
                        <button
                          className="cf-take"
                          aria-pressed={taken}
                          disabled={draft.whole !== undefined}
                          aria-label={t('第 {n} 处冲突：选用 {name}', { n: n + 1, name: side(v) })}
                          onClick={() => pick(n, v)}
                        >
                          {taken && <IconCheck aria-hidden="true" />}
                          {taken && choice!.take.length > 1 ? (
                            <T vars={{ n: place + 1 }}>{'已选用，排第 {n}'}</T>
                          ) : taken ? (
                            <T>已选用</T>
                          ) : (
                            <T vars={{ name: side(v) }}>{'选用 {name}'}</T>
                          )}
                        </button>
                        {s[v] ? (
                          <Lines text={s[v]} start={starts[i][column]} path={path} coloured={versions?.[column]} offset={starts[i][column] - 1} />
                        ) : (
                          <p className="cf-none">
                            <T>（这一方没有这几行）</T>
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
        <div className="cf-half" ref={bottom} data-testid="conflict-result">
          <div className="cf-heads">
            <div>
              <T>结果</T>
              {draft.whole !== undefined && hasMarkers(draft.whole) && (
                <small ref={morph} className="cf-warn" role="status">
                  <T>内容里还有冲突标记</T>
                </small>
              )}
            </div>
            {draft.whole !== undefined && (
              <button className="ws-tool" onClick={() => update({ choices: draft.choices })} {...tip(t('放弃全文编辑，回到逐处选择'))} aria-label={t('放弃全文编辑，回到逐处选择')}>
                <IconTurnBack />
              </button>
            )}
          </div>
          {draft.whole !== undefined ? (
            <CodeEditor path={path} original={mine} value={draft.whole} label={t('编辑全文')} change={(v) => update({ ...draft, whole: withEol(v, /\r\n/.test(draft.whole!) ? '\r\n' : eol) })} />
          ) : (
            segments.map((s, i) => {
              if (s.kind === 'same') return (
                  <Same
                    key={i}
                    text={s.text}
                    offsets={[result.from[i]]}
                    coloured={[settled]}
                    first={i === 0}
                    last={i === segments.length - 1}
                    path={path}
                  />
                )
              const n = ++below
              const choice = draft.choices[n]
              const chosen = choice && blockText(s, choice, eol)
              return (
                <div className="cf-block" key={i} data-block={n} data-current={n === at || undefined} data-open={!choice || undefined}>
                  <div className="cf-tools">
                    <span>
                      {!choice ? (
                        <T vars={{ n: n + 1 }}>{'第 {n} 处冲突：在上方选用一个或两个版本'}</T>
                      ) : choice.ai ? (
                        <span className="ai-mark">
                          <IconSparkle aria-hidden="true" />
                          <T>AI 建议</T>
                        </span>
                      ) : choice.text !== undefined ? (
                        <T>手动编辑</T>
                      ) : (
                        choice.take.map(side).join(' + ')
                      )}
                    </span>
                    <button
                      className="ws-tool"
                      aria-pressed={suggesting === n}
                      {...tip(t('AI 建议怎么合并'))}
                      aria-label={t('AI 建议第 {n} 处冲突', { n: n + 1 })}
                      onClick={single(() => {
                        setAt(n)
                        suggest(suggesting === n ? undefined : n)
                      })}
                    >
                      <IconSparkle />
                    </button>
                    {choice?.take.length === 2 && (
                      <button className="ws-tool" {...tip(t('交换先后顺序'))} aria-label={t('交换先后顺序')} onClick={() => set(n, swap(choice))}>
                        <IconSort />
                      </button>
                    )}
                    {editing === n ? (
                      <button className="ws-tool" {...tip(t('完成编辑'))} aria-label={t('完成编辑')} onClick={() => setEditing(undefined)}>
                        <IconCheck />
                      </button>
                    ) : (
                      <button
                        className="ws-tool"
                        {...tip(t('手动编辑'))}
                        aria-label={t('手动编辑第 {n} 处冲突', { n: n + 1 })}
                        onClick={() => {
                          set(n, { take: [], text: editable(s, choice, eol) })
                          setEditing(n)
                          setAt(n)
                        }}
                      >
                        <IconPencil />
                      </button>
                    )}
                    {choice && (
                      <button
                        className="ws-tool"
                        {...tip(t('清除选择'))}
                        aria-label={t('清除第 {n} 处冲突的选择', { n: n + 1 })}
                        onClick={() => {
                          setEditing(undefined)
                          set(n, undefined)
                        }}
                      >
                        <IconClose />
                      </button>
                    )}
                  </div>
                  {suggesting === n && (
                    <AiPanel
                      key={n}
                      title="AI 建议"
                      request={(job) => ({ op: 'resolve', repo: id, path, fingerprint: conflict.fingerprint, block: n, job })}
                      close={() => suggest(undefined)}
                      live={liveMerge}
                      result={({ merge }) =>
                        merge && (
                          <>
                            {!!merge.reason && <div className="selectable">{merge.reason}</div>}
                            {merge.text ? (
                              <div className="ai-lines">
                                <Lines text={merge.text} path={path} />
                              </div>
                            ) : (
                              <p className="cf-none">
                                <T>（这几行会被删除）</T>
                              </p>
                            )}
                            <div className="ai-actions">
                              <button
                                className="secondary"
                                onClick={() => {
                                  setEditing(undefined)
                                  set(n, { take: [], text: withEol(merge.text, eol), ai: true })
                                  suggest(undefined)
                                }}
                              >
                                <T>采用</T>
                              </button>
                            </div>
                          </>
                        )
                      }
                    />
                  )}
                  {editing === n && choice?.text !== undefined ? (
                    <CodeEditor path={path} original={s.ours} lead={result.lines.slice(0, result.from[i])} value={choice.text} label={t('手动编辑第 {n} 处冲突', { n: n + 1 })} change={(v) => set(n, { take: [], text: withEol(v, eol) })} />
                  ) : chosen ? (
                    <Lines text={chosen} path={path} coloured={settled} offset={result.from[i]} />
                  ) : (
                    choice && (
                      <p className="cf-none">
                        <T>（这几行会被删除）</T>
                      </p>
                    )
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </section>
  )
}
