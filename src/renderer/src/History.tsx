import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  Folder,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  History as HistoryIcon,
  List,
  Search,
  SearchX,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react'
import type { Command, Commit, DetailFile, Status } from '../../shared/ipc'
import { commitGraph } from './commitGraph'
import { refsKey, useRead, WorkspaceDiff, PathLabel, Stat, StatBar, FileIcon } from './WorkspaceDiff'
import { Avatar, Lbl, lbl, plainLabel, RefChips, Select, Ui, type Form, type Label, type Option } from './components'
import { Ago } from './Ago'
import { readStored, writeStored } from './persist'
import { nameError, newTagError } from '../../shared/names'
import { tagActions } from './tagActions'
import { ipcError, remoteStates, remoteStateText, type TagRemotes } from './useTagRemotes'
import { reachable } from './commitReach'
import { blockStarts, visibleRange, WINDOW_MIN } from './historyWindow'
import { dayGroup, fullTime, parseRefs, splitMatches, splitPath, type Phrase } from './format'

/** Identity of a day bucket: its text and values, so two months of the same name stay apart. */
const dayKey = (p: Phrase) => p.text + JSON.stringify(p.vars ?? {})
import { inlineCode, isPersonTrailer, parseMessage } from './commitMessage'
import { T, useTx, useTxPrimary } from './i18n'

export type Action = {
  label: Label
  icon: ReactNode
  run: () => void
  disabled?: boolean
  danger?: boolean
}
export type Context = (event: MouseEvent<HTMLElement>, actions: (Action | Option)[]) => void
export type Copy = (text: string, label: string) => Action
type Shared = {
  id: string
  status: Status
  copy: Copy
  context: Context
  write: (c: Command) => Promise<string | null>
  prompt: (f: Form) => void
  /** What the remotes were last found to have of the tags. */
  tagRemotes: TagRemotes
  /** Asks where to check a commit out in a new worktree. */
  worktree?: (from: string) => void
  /** The loaded commits that HEAD reaches (HEAD included); a branch can only be reset to one of these. */
  reach?: Set<string>
}

export const short = (hash: string) => hash.slice(0, 8)
const lane = (n: number) => `var(--lane-${n % 6})`

export function ActionButton({ action }: { action: Action }) {
  const t = useTx()
  const text = plainLabel(action.label, t)
  return (
    <button
      type="button"
      title={text}
      aria-label={text}
      className={action.danger ? 'ws-danger' : ''}
      disabled={action.disabled}
      onClick={action.run}
    >
      {action.icon}
    </button>
  )
}

function tagPrompt({ prompt, write, status }: Shared, c: Commit) {
  const existing = { tags: status.tags.map((t) => t.name), branches: status.branches.map((b) => b.name) }
  prompt({
    title: '为 {hash} 创建标签',
    vars: { hash: short(c.hash) },
    fields: [
      { label: '标签名称', validate: (v) => newTagError(v, existing) },
      { label: '标签说明', optional: true, multiline: true, hint: '填写说明会创建附注标签。' },
    ],
    confirm: '创建标签',
    submit: ([name, message]) => void write({ op: 'tagCreate', name, hash: c.hash, message }),
  })
}

function branchFromPrompt({ prompt, write, status }: Shared, c: Commit) {
  prompt({
    title: '从 {hash} 新建分支',
    vars: { hash: short(c.hash) },
    hint: '新分支从这个提交开始，并立即切换过去。',
    fields: [
      {
        label: '分支名称',
        validate: (v) =>
          nameError(v) || (status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
      },
    ],
    confirm: '创建并切换',
    submit: ([name]) => void write({ op: 'create', name, from: c.hash }),
  })
}

function checkoutPrompt({ prompt, write }: Shared, c: Commit) {
  prompt({
    title: '检出 {hash}',
    vars: { hash: short(c.hash) },
    hint:
      '检出后 HEAD 会脱离分支：之后在这里做的提交不属于任何分支，切回分支后可能找不到。要在这里继续开发，请先从它新建分支。有改动会被覆盖时，Git 会拒绝切换。',
    fields: [],
    confirm: '检出',
    submit: () => void write({ op: 'checkout', hash: c.hash }),
  })
}

/** Menu entries shared by a history row and the commit detail. */
function commitActions(shared: Shared, c: Commit): Option[] {
  const { status, copy, write } = shared
  const dirty = status.changes.length > 0
  const here = !status.detached && !!status.branch
  const isHead = c.hash === status.head
  const items: Option[] = [
    ['复制提交哈希', copy(c.hash, '复制提交哈希').run],
    ['复制短哈希', copy(short(c.hash), '复制短哈希').run],
    ['复制标题', copy(c.subject, '复制标题').run],
    ['在此创建标签…', () => tagPrompt(shared, c)],
  ]
  items.push(['从此提交新建分支…', () => branchFromPrompt(shared, c)])
  if (shared.worktree) items.push(['在新工作树中检出…', () => shared.worktree!(c.hash)])
  if (!isHead) items.push(['检出此提交（分离 HEAD）…', () => checkoutPrompt(shared, c)])
  // A merge commit is picked or reverted relative to its first parent.
  const merge = c.parents.length > 1
  const mainline = merge ? { mainline: 1 } : {}
  items.push([
    merge ? 'Cherry-pick 合并提交到当前分支…' : 'Cherry-pick 到当前分支…',
    () =>
      shared.prompt({
        title: 'Cherry-pick 提交',
        hint: dirty
          ? '工作区有未提交的更改，请先提交或储藏后再试。'
          : merge
            ? '把合并提交 {hash} {subject} 相对第一父提交的更改作为新提交应用到 {branch}。遇到冲突时可在工作区中止。'
            : '把 {hash} {subject} 的更改作为新提交应用到 {branch}。遇到冲突时可在工作区中止。',
        vars: { hash: short(c.hash), subject: c.subject, branch: status.branch ?? '' },
        fields: [],
        confirm: '拣选',
        submit: () => void write({ op: 'cherryPick', hash: c.hash, ...mainline }),
      }),
  ])
  items.push([
    merge ? 'Revert 合并提交…' : 'Revert 此提交…',
    () =>
      shared.prompt({
        title: 'Revert 提交',
        hint: dirty
          ? '工作区有未提交的更改，请先提交或储藏后再试。'
          : merge
            ? '创建一个新提交来撤销合并提交 {hash} 带进来的更改（以第一父提交为主线），历史不会被改写。之后再合并同一个分支时，需要先还原这次 Revert。'
            : '创建一个新提交来撤销 {hash} 的更改，历史不会被改写。',
        vars: { hash: short(c.hash) },
        fields: [],
        confirm: '还原',
        submit: () => void write({ op: 'revert', hash: c.hash, ...mainline }),
      }),
  ])
  if (here && !isHead && !status.operation) {
    items.push([lbl('将 {branch} 变基到此提交…', { branch: status.branch }), () => void write({ op: 'rebase', onto: c.hash })])
    // Only commits no remote has can be left behind; the main process checks every remote.
    if (shared.reach?.has(c.hash) !== false && (!status.upstream || status.outgoing.length)) {
      items.push(['重置到此提交，更改保留在暂存区…', () => void write({ op: 'resetTo', hash: c.hash, mode: 'soft' }), 'danger'])
      items.push(['重置到此提交，更改保留在工作区…', () => void write({ op: 'resetTo', hash: c.hash, mode: 'mixed' }), 'danger'])
    }
  }
  // A commit the upstream already has can't be undone (the main process checks every remote too).
  // Not during a merge or rebase either, where Git refuses to reset.
  const pushed = !!status.upstream && !status.outgoing.includes(c.hash)
  if (isHead && c.parents.length === 1 && !pushed && !status.operation)
    items.push(['撤销此提交（保留更改）', () => void write({ op: 'undoCommit', hash: c.hash }), 'danger'])
  return items
}

/** Text with case-insensitive matches of the search wrapped in <mark>. */
function Matched({ text, needle }: { text: string; needle: string }) {
  return splitMatches(text, needle).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

const HEADING_H = 26

function HistoryRows({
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
  const mid = h / 2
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
        <svg className="ws-graph" aria-hidden="true" style={{ width }} height={HEADING_H}>
          {[...row.through, ...(row.incoming ? [row.lane] : [])].map((l) => (
            <path key={l} d={`M${x(l)} 0v${HEADING_H}`} stroke={lane(l)} />
          ))}
        </svg>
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
        const cx = x(row.lane)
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
              <svg className="ws-graph" aria-hidden="true" style={{ width }} height={h}>
                {row.through.map((l) => (
                  <path key={l} d={`M${x(l)} 0v${h}`} stroke={lane(l)} data-lc={l % 6} pathLength={1} />
                ))}
                {row.incoming && <path d={`M${cx} 0v${mid}`} stroke={lane(row.lane)} data-lc={row.lane % 6} pathLength={1} />}
                {row.targets.map((l) => (
                  <path
                    data-lc={l % 6}
                    pathLength={1}
                    key={'p' + l}
                    d={l === row.lane ? `M${cx} ${mid}v${mid}` : `M${cx} ${mid}C${cx} ${h - 6} ${x(l)} ${mid + 6} ${x(l)} ${h}`}
                    stroke={lane(l)}
                  />
                ))}
                {row.external && <path d={`M${cx} ${mid}v${mid - 4}`} strokeDasharray="3 3" stroke={lane(row.lane)} />}
                {(head || selected === c.hash) && (
                  <circle className="ws-halo" cx={cx} cy={mid} r={9.5} fill={lane(row.lane)} stroke="none" />
                )}
                {merge ? (
                  <rect
                    x={cx - 4.5}
                    y={mid - 4.5}
                    width={9}
                    height={9}
                    rx={1.5}
                    transform={`rotate(45 ${cx} ${mid})`}
                    fill="var(--surface)"
                    stroke={lane(row.lane)}
                    strokeWidth={2}
                  />
                ) : (
                  <circle
                    className="ws-node"
                    cx={cx}
                    cy={mid}
                    r={head ? 5.5 : 4.5}
                    fill={head ? 'var(--surface)' : lane(row.lane)}
                    stroke={head ? lane(row.lane) : 'var(--surface)'}
                    strokeWidth={head ? 3 : 1.5}
                  />
                )}
              </svg>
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

/** Light Markdown for commit bodies: paragraphs, lists and `code`. */
function Inline({ text }: { text: string }) {
  return inlineCode(text).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
}

function MessageBody({ body }: { body: string }) {
  const { blocks, trailers } = useMemo(() => parseMessage(body), [body])
  const [open, setOpen] = useState(false)
  const lines = blocks.reduce((n, b) => n + (b.kind === 'p' ? b.text.split('\n').length : b.items.length), 0)
  const long = lines > 6
  const people = trailers.filter(isPersonTrailer)
  const others = trailers.filter((t) => !isPersonTrailer(t))
  return (
    <>
      {!!blocks.length && (
        <div className="ws-body-text selectable" data-clamp={(long && !open) || undefined}>
          {blocks.map((b, i) =>
            b.kind === 'p' ? (
              <p key={i}>
                <Inline text={b.text} />
              </p>
            ) : b.ordered ? (
              <ol key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </ul>
            ),
          )}
        </div>
      )}
      {long && (
        <button className="ws-more-text" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown aria-hidden="true" />
          {open ? <T>收起</T> : <T vars={{ count: lines }}>{'展开全部（{count} 行）'}</T>}
        </button>
      )}
      {!!others.length && (
        <dl className="ws-trailers selectable">
          {others.map((t, i) => (
            <div key={i}>
              <dt>{t.key}</dt>
              <dd>{t.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!people.length && (
        <div className="ws-people">
          <span className="ws-stack" aria-hidden="true">
            {people.slice(0, 4).map((t, i) => (
              <Avatar key={i} name={t.name!} small />
            ))}
          </span>
          <span className="selectable">
            {people.map((t, i) => (
              <span key={i} title={`${t.key}: ${t.value}`}>
                {i > 0 && '、'}
                {t.name}
                <small>
                  {' '}
                  {/co-authored/i.test(t.key) ? <T>协作</T> : t.key.replace(/-by$/i, '')}
                </small>
              </span>
            ))}
          </span>
        </div>
      )}
    </>
  )
}

/** Files of a commit, flat or grouped under their folders. */
function FileList({
  files,
  path,
  pick,
  context,
  copy,
  tree,
}: {
  files: DetailFile[]
  path: string
  pick: (path: string) => void
  context: Context
  copy: Copy
  tree: boolean
}) {
  const t = useTx()
  const rows: ReactNode[] = []
  let folder: string | undefined
  const sorted = tree ? [...files].sort((a, b) => a.path.localeCompare(b.path)) : files
  for (const [index, f] of sorted.entries()) {
    const [dir, name] = splitPath(f.path)
    if (tree && dir !== folder) {
      folder = dir
      rows.push(
        <div key={'d' + dir} className="ws-folder" title={dir || t('仓库根目录')}>
          <Folder aria-hidden="true" />
          <span className="ws-clip">{dir ? dir.slice(0, -1) : <T>（根目录）</T>}</span>
        </div>,
      )
    }
    rows.push(
      <button
        className="ws-file ws-enter"
        style={{ '--i': index } as CSSProperties}
        data-nested={tree || undefined}
        key={f.path}
        data-current={f.path === path}
        aria-pressed={f.path === path}
        onClick={() => pick(f.path)}
        onContextMenu={(e) => context(e, [copy(f.path, '复制路径')])}
      >
        <b className="st" data-code={f.status}>
          {f.status}
        </b>
        {tree ? (
          <>
            <FileIcon path={f.path} />
            <span className="ws-path" title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
              <span className="ws-name">{name}</span>
            </span>
          </>
        ) : (
          <PathLabel path={f.path} oldPath={f.oldPath} />
        )}
        <Stat added={f.added} removed={f.removed} />
      </button>,
    )
  }
  return (
    <div data-list className="ws-files">
      {rows}
    </div>
  )
}

/**
 * The tags on a commit: who made each and its message, and the last check of whether each remote has it
 * (the check itself talks to the remotes, so it only runs when asked, here or from the sidebar).
 */
function CommitTags({ commit, shared }: { commit: Commit; shared: Shared }) {
  const t = useTx()
  const { id, status, copy, context, write, tagRemotes } = shared
  const { data, message } = useRead(id, status, { op: 'tagInfo', hash: commit.hash })
  const { answers, checking, check } = tagRemotes
  if (data && !data.length) return null
  return (
    <section className="ws-tags" aria-label={t('标签')}>
      <div className="ws-tags-head">
        <span>
          <Tag aria-hidden="true" />
          <T>标签</T>
        </span>
        {!!status.remotes.length && !!data?.length && (
          <button className="secondary" disabled={checking} onClick={() => void check()}>
            {checking ? <T>检查中…</T> : answers ? <T>重新检查远程</T> : <T>检查远程</T>}
          </button>
        )}
      </div>
      {message ??
        data?.map((tag) => (
          <div className="ws-tag" key={tag.name}>
            <div className="ws-tag-line">
              <button
                className="ws-tag-name"
                title={t('标签 {name}：复制、推送或删除', { name: tag.name })}
                aria-haspopup="menu"
                onClick={(e) =>
                  context(e, tagActions(status, { name: tag.name, hash: commit.hash }, (text) => copy(text, '复制标签名').run(), write, tagRemotes.recheck))
                }
              >
                <b className="selectable">{tag.name}</b>
              </button>
              {tag.annotated && (
                <span className="badge" title={t('附注标签：带说明和署名')}>
                  <T>附注</T>
                </span>
              )}
              {tag.annotated && (
                <small className="ws-tag-by">
                  {tag.tagger} · <Ago date={tag.date} />
                </small>
              )}
            </div>
            {tag.message && <p className="ws-tag-message selectable">{tag.message}</p>}
            {answers && (
              <div className="ws-tag-remotes">
                {remoteStates(status.remotes, answers, tag).map((r) => (
                  <span key={r.remote} className="ws-tag-remote" data-state={r.state} title={r.error}>
                    <T vars={{ remote: r.remote }}>{remoteStateText[r.state]}</T>
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
    </section>
  )
}

function CommitDetail({
  commit,
  loaded,
  choose,
  shared,
  byAuthor,
}: {
  commit: Commit
  loaded: Set<string>
  choose: (hash: string) => void
  shared: Shared
  byAuthor: (author: string) => void
}) {
  const t = useTx()
  const { id, status, copy, context } = shared
  const { data, message } = useRead(id, status, { op: 'detail', hash: commit.hash })
  const [picked, select] = useState('')
  const [copied, setCopied] = useState(false)
  const [filesOpen, setFilesOpen] = useState(true)
  const [tree, setTree] = useState(false)
  const flow = useRef<HTMLDivElement>(null)
  const [subject, ...rest] = (data?.message ?? commit.subject).split('\n')
  const body = rest.join('\n').trim()
  const files = data?.files ?? []
  // The first file is shown right away; picking another scrolls its diff into view.
  const path = files.some((f) => f.path === picked) ? picked : (files[0]?.path ?? '')
  const file = files.find((f) => f.path === path)
  const pick = (next: string) => {
    select(next)
    requestAnimationFrame(() => flow.current?.querySelector('.ws-diff')?.scrollIntoView({ block: 'start' }))
  }
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind !== 'file' || files.length < 2) return
      const i = files.findIndex((f) => f.path === path)
      pick(files[(i + step + files.length) % files.length].path)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  })
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const total = files.reduce(
    (sum, f) => ({ added: sum.added + Math.max(0, f.added), removed: sum.removed + Math.max(0, f.removed) }),
    { added: 0, removed: 0 },
  )
  const committerDiffers = commit.committer !== commit.author
  // Rebases and amends give a later commit time; a few seconds' difference is just commit latency.
  const recommitted = Math.abs(Date.parse(commit.committerDate) - Date.parse(commit.date)) > 60_000
  return (
    <>
      <div className="ws-flow" ref={flow}>
        <div className="ws-info" aria-label={t('提交详情')}>
          <div className="ws-subject-row">
            <h2 className="selectable">{subject || <T>（无标题）</T>}</h2>
            <div className="ws-subject-tools">
              <button
                title={copied ? t('已复制') : t('复制提交哈希 {hash}', { hash: commit.hash })}
                aria-label={t('复制提交哈希')}
                onClick={() => {
                  copy(commit.hash, '复制提交哈希').run()
                  setCopied(true)
                }}
              >
                {copied ? <Check className="ok" /> : <Copy />}
              </button>
              <button title={t('在此创建标签…')} aria-label={t('在此创建标签')} onClick={() => tagPrompt(shared, commit)}>
                <Tag />
              </button>
              <button title={t('更多提交操作')} aria-label={t('提交操作')} onClick={(e) => context(e, commitActions(shared, commit))}>
                <Ellipsis />
              </button>
            </div>
          </div>
          {!!commit.refs && (
            <div className="ws-refs">
              <RefChips
                refs={parseRefs(commit.refs, status.remotes.map((r) => r.name))}
                onTag={(name, e) => {
                  const tag = status.tags.find((x) => x.name === name)
                  if (tag) context(e, tagActions(status, tag, (text) => copy(text, '复制标签名').run(), shared.write, shared.tagRemotes.recheck))
                }}
              />
            </div>
          )}
          {body && <MessageBody body={body} />}
          <dl className="ws-facts">
            <div>
              <dt>
                <T>作者</T>
              </dt>
              <dd className="selectable">
                <button
                  className="ws-author"
                  title={t('只看 {author} 的提交', { author: commit.author })}
                  onClick={() => byAuthor(commit.author)}
                >
                  <Avatar name={commit.author} small />
                  <strong>{commit.author}</strong>
                </button>
                <small title={fullTime(commit.date)}>
                  <Ago date={commit.date} />
                </small>
              </dd>
            </div>
            {(committerDiffers || recommitted) && (
              <div>
                <dt>
                  <T>提交者</T>
                </dt>
                <dd className="selectable">
                  {committerDiffers && <Avatar name={commit.committer} small />}
                  {committerDiffers && <strong>{commit.committer}</strong>}
                  <small title={fullTime(commit.committerDate)}>
                    <Ago date={commit.committerDate} />
                  </small>
                </dd>
              </div>
            )}
            <div>
              <dt>
                <T>时间</T>
              </dt>
              <dd className="selectable">{fullTime(commit.date)}</dd>
            </div>
            <div>
              <dt>
                <T>哈希</T>
              </dt>
              <dd>
                <button
                  className="ws-hash"
                  title={t('复制 {hash}', { hash: commit.hash })}
                  onClick={() => {
                    copy(commit.hash, '复制提交哈希').run()
                    setCopied(true)
                  }}
                >
                  <code>{short(commit.hash)}</code>
                  {copied ? <Check className="ok" /> : <Copy />}
                </button>
              </dd>
            </div>
            {!!commit.parents.length && (
              <div>
                <dt>
                  <T>父提交</T>
                </dt>
                <dd>
                  {commit.parents.map((hash) => (
                    <button
                      key={hash}
                      className="ws-hash"
                      title={loaded.has(hash) ? t('查看 {hash}', { hash }) : t('查看 {hash}（读取单个提交）', { hash })}
                      onClick={() => choose(hash)}
                    >
                      <code>{short(hash)}</code>
                    </button>
                  ))}
                </dd>
              </div>
            )}
          </dl>
          {status.tags.some((x) => x.hash === commit.hash) && <CommitTags commit={commit} shared={shared} />}
          {message ||
            (data && !!files.length && (
              <>
                <div className="ws-files-head">
                  <button
                    className="ws-files-toggle"
                    aria-expanded={filesOpen}
                    onClick={() => setFilesOpen(!filesOpen)}
                  >
                    <ChevronDown aria-hidden="true" />
                    <T>更改的文件</T>
                    <span className="badge">{files.length}</span>
                  </button>
                  <Stat {...total} />
                  <StatBar {...total} />
                  <span className="ws-view-toggle" role="group" aria-label={t('文件列表显示方式')}>
                    <button aria-pressed={!tree} title={t('平铺列表')} aria-label={t('平铺列表')} onClick={() => setTree(false)}>
                      <List />
                    </button>
                    <button aria-pressed={tree} title={t('按目录分组')} aria-label={t('按目录分组')} onClick={() => setTree(true)}>
                      <FolderTree />
                    </button>
                  </span>
                </div>
                {filesOpen && (
                  <FileList files={files} path={path} pick={pick} context={context} copy={copy} tree={tree} />
                )}
              </>
            ))}
        </div>
        {file ? (
          <WorkspaceDiff
            id={id}
            status={status}
            path={file.path}
            oldPath={file.oldPath}
            hash={commit.hash}
            side="commit"
            menu={context}
            flow
          />
        ) : (
          data &&
          !files.length && (
            <div className="ws-empty">
              <GitCommitHorizontal aria-hidden="true" />
              <span>
                <T>此提交没有文件变化</T>
              </span>
            </div>
          )
        )}
      </div>
      <div className="ws-overview-slot" />
    </>
  )
}

type Filters = { query: string; author: string; path: string; days: number; current: boolean }
const blank: Filters = { query: '', author: '', path: '', days: 0, current: false }
const looksLikeHash = (v: string) => /^[0-9a-f]{7,40}$/i.test(v.trim())
/** Saved filters of a repository, kept only if every field has the right type. */
function savedFilters(id: string): Filters {
  const v = readStored<Partial<Filters>>('history:' + id, {})
  return {
    query: typeof v.query === 'string' ? v.query : '',
    author: typeof v.author === 'string' ? v.author : '',
    path: typeof v.path === 'string' ? v.path : '',
    days: typeof v.days === 'number' ? v.days : 0,
    current: v.current === true,
  }
}
const periods = [
  { value: 0, label: '不限时间' },
  { value: 1, label: '24 小时内' },
  { value: 7, label: '7 天内' },
  { value: 30, label: '30 天内' },
  { value: 365, label: '一年内' },
]

export function HistoryView({
  layout,
  scope,
  setScope,
  reveal,
  ...shared
}: Shared & {
  layout: (list: ReactNode, detail: ReactNode) => ReactNode
  /** Branches the commits are limited to (not saved with the filters). */
  scope?: string[]
  setScope?: (names?: string[]) => void
  /** A commit to select and scroll to; each new object asks again, even for the same commit. */
  reveal?: { hash: string }
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const { id, status } = shared
  const [saved] = useState(() => savedFilters(id))
  const [input, setInput] = useState(saved)
  const [panel, setPanel] = useState(false)
  const refs = refsKey(status)
  const [page, update] = useState<{ filters: Filters; refs: string; previous: Commit[] }>({
    filters: saved,
    refs,
    previous: [],
  })
  const [selected, select] = useState('')
  // A commit that is not in the loaded pages (a parent, or a hash typed into the search) is read on its own.
  const [single, setSingle] = useState<Commit>()
  const [jumpError, setJumpError] = useState('')
  const wanted = useRef('')
  /** `keep`: also hold a loaded commit as the single pick, so a list that reloads under a search does not blank the detail. */
  const choose = (hash: string, keep = false) => {
    wanted.current = hash
    select(hash)
    setJumpError('')
    const known = hash ? list.find((c) => c.hash === hash) : undefined
    if (!hash || known) return setSingle(keep ? known : undefined)
    window.nova.run(id, { op: 'commitInfo', rev: hash }).then(
      (c) => {
        // Only the latest request may show: an older answer must not replace a newer pick.
        if (wanted.current === hash) setSingle(c)
      },
      (e) => setJumpError(ipcError(e)),
    )
  }
  // Loaded pages are only dropped when HEAD or a ref moved, not when status was merely re-read.
  if (page.refs !== refs) update({ ...page, refs, previous: [] })
  const { filters } = page
  const { data, message } = useRead(
    id,
    status,
    {
      op: 'history',
      query: filters.query,
      skip: page.previous.length,
      ...(filters.author && { author: filters.author }),
      ...(filters.path && { path: filters.path }),
      ...(filters.days && { days: filters.days }),
      ...(filters.current && { current: true }),
      ...(scope?.length ? { refs: scope } : {}),
    },
    'rows',
  )
  const list = useMemo(
    () => Array.from(new Map([...page.previous, ...(data ?? [])].map((c) => [c.hash, c])).values()),
    [page.previous, data],
  )
  const loaded = useMemo(() => new Set(list.map((c) => c.hash)), [list])
  const reach = useMemo(() => reachable(list, status.head), [list, status.head])
  const shown = { ...shared, reach }
  const commit = list.find((c) => c.hash === selected) ?? (single?.hash === selected ? single : undefined) ?? list[0]
  // A revealed commit is selected, and its row scrolled into view once it is on the page (it may arrive late).
  const revealed = useRef<{ hash: string }>(undefined)
  const [scrollTo, setScrollTo] = useState<{ hash: string }>()
  const scrolled = useCallback(() => setScrollTo(undefined), [])
  useEffect(() => {
    if (!reveal || revealed.current === reveal) return
    revealed.current = reveal
    setScrollTo({ hash: reveal.hash })
    choose(reveal.hash)
  })
  // A commit that is not on the loaded page is not scrolled to later, when a further page happens to have it.
  useEffect(() => {
    if (scrollTo && data && !loaded.has(scrollTo.hash)) setScrollTo(undefined)
  }, [scrollTo, data, loaded])
  const apply = (next: Filters) => {
    setPanel(false)
    const clean = {
      query: next.query.trim(),
      author: next.author.trim(),
      path: next.path.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
      days: next.days,
      current: next.current,
    }
    setInput(clean)
    writeStored('history:' + id, clean)
    update({ filters: clean, refs, previous: [] })
    select('')
    setSingle(undefined)
    setJumpError('')
  }
  // The chips: the name of each filter (for its clear button) and the text it shows.
  const active: { name: string; chip: Label }[] = [
    ...(filters.author ? [{ name: '作者', chip: lbl('作者：{value}', { value: filters.author }) }] : []),
    ...(filters.path ? [{ name: '路径', chip: lbl('路径：{value}', { value: filters.path }) }] : []),
    ...(periods.some((p) => p.value === filters.days && p.value)
      ? [{ name: '时间', chip: lbl('时间：{value}', { value: periods.find((p) => p.value === filters.days)!.label }) }]
      : []),
    ...(filters.current ? [{ name: '范围', chip: lbl('范围：{value}', { value: '仅当前分支' }) }] : []),
    ...(scope?.length ? [{ name: '分支', chip: lbl('分支：所选 {count} 个', { count: scope.length }) }] : []),
  ]
  const filtered = !!(filters.query || active.length)
  return layout(
    <>
      <form
        className="ws-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          // An exact tag name, or the start of a loaded commit's hash, opens that commit in the list as it is
          // (no message search). Any other hash is read on its own, whichever branch it is on.
          const q = input.query.trim()
          const target =
            status.tags.find((x) => x.name === q)?.hash ??
            (looksLikeHash(q) ? list.find((c) => c.hash.startsWith(q.toLowerCase()))?.hash : undefined)
          if (target) {
            apply({ ...input, query: '' })
            setScrollTo({ hash: target })
            choose(target, true)
          } else {
            apply(input)
            if (looksLikeHash(q)) choose(q)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && panel) {
            e.stopPropagation()
            setPanel(false)
          }
        }}
      >
        <Search aria-hidden="true" />
        <input
          type="search"
          aria-label={t('搜索提交信息')}
          placeholder={tp('搜索提交信息、哈希或标签，回车确认')}
          value={input.query}
          maxLength={256}
          onChange={(e) => {
            setInput({ ...input, query: e.target.value })
            if (!e.target.value && filters.query) apply({ ...input, query: '' })
          }}
        />
        <button
          type="button"
          className="ws-tool"
          aria-pressed={filters.current}
          title={filters.current ? t('正在只看当前分支，点击恢复所有分支') : t('只看当前分支的提交')}
          aria-label={t('仅当前分支')}
          onClick={() => apply({ ...input, current: !filters.current })}
        >
          <GitBranch />
        </button>
        <button
          type="button"
          className="ws-tool"
          aria-pressed={panel || !!active.length}
          aria-expanded={panel}
          title={t('筛选：作者、路径、时间')}
          aria-label={t('筛选')}
          onClick={() => setPanel(!panel)}
        >
          <SlidersHorizontal />
          {!!active.length && <span className="badge accent">{active.length}</span>}
        </button>
        {panel && (
          <div className="ws-filters">
            <label>
              <span>
                <T>作者</T>
              </span>
              <input
                value={input.author}
                maxLength={256}
                placeholder={tp('姓名或邮箱的一部分')}
                onChange={(e) => setInput({ ...input, author: e.target.value })}
              />
            </label>
            <label>
              <span>
                <T>路径</T>
              </span>
              <input
                value={input.path}
                maxLength={4096}
                placeholder={tp('如 src/main 或 README.md')}
                onChange={(e) => setInput({ ...input, path: e.target.value })}
              />
            </label>
            <div className="ws-filters-row">
              <Select label={t('时间范围')} value={input.days} options={periods} onChange={(days) => apply({ ...input, days })} />
              <button className="primary">
                <T>应用</T>
              </button>
            </div>
          </div>
        )}
      </form>
      {!!active.length && (
        <div className="ws-active-filters">
          {active.map(({ name, chip }) => (
            <span key={name} className="chip" title={plainLabel(chip, t)}>
              <span>
                <Lbl label={chip} />
              </span>
              <button
                aria-label={t('清除{name}筛选', { name })}
                title={t('清除{name}筛选', { name })}
                onClick={() => {
                  if (name === '分支') return setScope?.(undefined)
                  const patch: Partial<Filters> =
                    name === '作者' ? { author: '' } : name === '路径' ? { path: '' } : name === '时间' ? { days: 0 } : { current: false }
                  apply({ ...filters, ...patch })
                }}
              >
                <X />
              </button>
            </span>
          ))}
          <button
            className="ws-clear"
            onClick={() => {
              setScope?.(undefined)
              apply(blank)
            }}
          >
            <T>全部清除</T>
          </button>
        </div>
      )}
      {jumpError && (
        <div className="ws-note ws-error selectable" role="alert">
          <span>{jumpError}</span>
        </div>
      )}
      <div className="ws-scroll" key={JSON.stringify(filters)}>
        <HistoryRows
          list={list}
          selected={commit?.hash}
          choose={choose}
          shared={shown}
          needle={filters.query}
          scrollTo={scrollTo}
          scrolled={scrolled}
        />
        {message ||
          (!list.length ? (
            <div className="ws-empty">
              {filtered ? <SearchX aria-hidden="true" /> : <HistoryIcon aria-hidden="true" />}
              <strong>{filtered ? <T>没有匹配的提交</T> : <T>暂无提交</T>}</strong>
              <span>
                {filtered ? (
                  filters.query ? (
                    <T vars={{ query: filters.query }}>{'未找到包含“{query}”的提交信息。'}</T>
                  ) : (
                    <T>没有符合筛选条件的提交。</T>
                  )
                ) : (
                  <T>完成第一次提交后会显示在这里。</T>
                )}
              </span>
              {filtered && (
                <button className="secondary" onClick={() => apply(blank)}>
                  <T>清除搜索和筛选</T>
                </button>
              )}
            </div>
          ) : data?.length === 50 ? (
            <button className="ws-more" onClick={() => update({ ...page, previous: list })}>
              <T>加载更多提交</T>
            </button>
          ) : (
            <div className="ws-end">
              <span>
                <T vars={{ count: list.length }}>{'已显示全部 {count} 个提交'}</T>
              </span>
            </div>
          ))}
      </div>
    </>,
    commit ? (
      <CommitDetail
        key={commit.hash}
        commit={commit}
        loaded={loaded}
        choose={choose}
        shared={shown}
        byAuthor={(author) => apply({ ...filters, author })}
      />
    ) : (
      <div className="ws-empty">
        <HistoryIcon aria-hidden="true" />
        <span>{message ? <T>正在读取历史…</T> : <T>选择提交查看详情</T>}</span>
      </div>
    ),
  )
}
