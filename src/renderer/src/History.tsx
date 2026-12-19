import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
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
import { Avatar, RefChips, Select, Ui, type Form, type Option } from './components'
import { Ago } from './Ago'
import { readStored, writeStored } from './persist'
import { nameError } from '../../shared/names'
import { dayGroup, fullTime, parseRefs, splitMatches, splitPath } from './format'
import { inlineCode, isPersonTrailer, parseMessage } from './commitMessage'

export type Action = {
  label: string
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
}
export const short = (hash: string) => hash.slice(0, 8)
const lane = (n: number) => `var(--lane-${n % 6})`

export function ActionButton({ action }: { action: Action }) {
  return (
    <button
      type="button"
      title={action.label}
      aria-label={action.label}
      className={action.danger ? 'ws-danger' : ''}
      disabled={action.disabled}
      onClick={action.run}
    >
      {action.icon}
    </button>
  )
}

function tagPrompt({ prompt, write }: Shared, c: Commit) {
  prompt({
    title: `为 ${short(c.hash)} 创建标签`,
    fields: ['标签名称', { label: '标签说明', optional: true, multiline: true, hint: '填写说明会创建附注标签。' }],
    confirm: '创建标签',
    submit: ([name, message]) => void write({ op: 'tagCreate', name, hash: c.hash, message }),
  })
}

function branchFromPrompt({ prompt, write, status }: Shared, c: Commit) {
  prompt({
    title: `从 ${short(c.hash)} 新建分支`,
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

/** Menu entries shared by a history row and the commit detail. */
function commitActions(shared: Shared, c: Commit): Option[] {
  const { status, copy, write } = shared
  const items: Option[] = [
    ['复制提交哈希', copy(c.hash, '复制提交哈希').run],
    ['复制标题', copy(c.subject, '复制标题').run],
    ['在此创建标签…', () => tagPrompt(shared, c)],
  ]
  items.push(['从此提交新建分支…', () => branchFromPrompt(shared, c)])
  if (c.parents.length <= 1) {
    const dirty = status.changes.length > 0
    items.push([
      'Cherry-pick 到当前分支…',
      () =>
        shared.prompt({
          title: 'Cherry-pick 提交',
          hint: dirty
            ? '工作区有未提交的更改，请先提交或储藏后再试。'
            : `把 ${short(c.hash)} ${c.subject} 的更改作为新提交应用到 ${status.branch}。遇到冲突时可在工作区中止。`,
          fields: [],
          confirm: '拣选',
          submit: () => void write({ op: 'cherryPick', hash: c.hash }),
        }),
    ])
    items.push([
      'Revert 此提交…',
      () =>
        shared.prompt({
          title: 'Revert 提交',
          hint: dirty
            ? '工作区有未提交的更改，请先提交或储藏后再试。'
            : `创建一个新提交来撤销 ${short(c.hash)} 的更改，历史不会被改写。`,
          fields: [],
          confirm: '还原',
          submit: () => void write({ op: 'revert', hash: c.hash }),
        }),
    ])
  }
  // A commit the upstream already has can't be undone (the main process checks every remote too).
  // Not during a merge or rebase either, where Git refuses to reset.
  const pushed = !!status.upstream && !status.outgoing.includes(c.hash)
  if (c.hash === status.head && c.parents.length === 1 && !pushed && !status.operation)
    items.push(['撤销此提交（保留更改）', () => void write({ op: 'undoCommit', hash: c.hash }), 'danger'])
  return items
}

/** Text with case-insensitive matches of the search wrapped in <mark>. */
function Matched({ text, needle }: { text: string; needle: string }) {
  return splitMatches(text, needle).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

function HistoryRows({
  list,
  selected,
  choose,
  shared,
  needle,
}: {
  list: Commit[]
  selected?: string
  choose: (hash: string) => void
  shared: Shared
  needle: string
}) {
  const graph = useMemo(() => commitGraph(list), [list])
  const compact = useContext(Ui)!.prefs.density === 'compact'
  const h = compact ? 38 : 44
  const mid = h / 2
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
  return (
    <div
      data-list
      className="ws-history"
      data-draw={draw || undefined}
      style={{ minWidth: width + 160 }}
      onPointerOver={hover}
      onPointerLeave={(e) => delete e.currentTarget.dataset.hl}
    >
      {list.map((c, i) => {
        const row = graph.rows[i]
        const cx = x(row.lane)
        const head = c.hash === status.head
        const merge = c.parents.length > 1
        const parents = c.parents.map(short).join(', ') || '无'
        const group = dayGroup(c.date)
        const header = i === 0 || dayGroup(list[i - 1].date) !== group
        const sync = outgoing.has(c.hash) ? 'out' : incoming.has(c.hash) ? 'in' : undefined
        return (
          <div key={c.hash} role="none" style={{ display: 'contents' }}>
            {header && (
              <div className="ws-day" role="presentation">
                <svg className="ws-graph" aria-hidden="true" style={{ width }} height="26">
                  {[...row.through, ...(row.incoming ? [row.lane] : [])].map((l) => (
                    <path key={l} d={`M${x(l)} 0v26`} stroke={lane(l)} />
                  ))}
                </svg>
                <span>{group}</span>
              </div>
            )}
            <button
              className="ws-commit"
              aria-pressed={selected === c.hash}
              data-current={selected === c.hash}
              data-lc={row.lane % 6}
              data-merge={merge || undefined}
              data-head={head || undefined}
              style={{ '--lc': lane(row.lane) } as CSSProperties}
              title={`${c.subject}\n${c.author} · ${fullTime(c.date)}\n${c.hash}\n父提交 ${parents}`}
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
                    {c.subject ? <Matched text={c.subject} needle={needle} /> : '（无标题）'}
                  </span>
                  {sync && (
                    <span
                      className="ws-sync-mark"
                      data-dir={sync}
                      title={sync === 'out' ? '尚未推送到上游' : '上游有此提交，尚未拉取'}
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
          {open ? '收起' : `展开全部（${lines} 行）`}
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
                <small> {/co-authored/i.test(t.key) ? '协作' : t.key.replace(/-by$/i, '')}</small>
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
  const rows: ReactNode[] = []
  let folder: string | undefined
  const sorted = tree ? [...files].sort((a, b) => a.path.localeCompare(b.path)) : files
  for (const [index, f] of sorted.entries()) {
    const [dir, name] = splitPath(f.path)
    if (tree && dir !== folder) {
      folder = dir
      rows.push(
        <div key={'d' + dir} className="ws-folder" title={dir || '仓库根目录'}>
          <Folder aria-hidden="true" />
          <span className="ws-clip">{dir ? dir.slice(0, -1) : '（根目录）'}</span>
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
        <div className="ws-info" aria-label="提交详情">
          <div className="ws-subject-row">
            <h2 className="selectable">{subject || '（无标题）'}</h2>
            <div className="ws-subject-tools">
              <button
                title={copied ? '已复制' : `复制提交哈希 ${commit.hash}`}
                aria-label="复制提交哈希"
                onClick={() => {
                  copy(commit.hash, '复制提交哈希').run()
                  setCopied(true)
                }}
              >
                {copied ? <Check className="ok" /> : <Copy />}
              </button>
              <button title="在此创建标签…" aria-label="在此创建标签" onClick={() => tagPrompt(shared, commit)}>
                <Tag />
              </button>
              <button title="更多提交操作" aria-label="提交操作" onClick={(e) => context(e, commitActions(shared, commit))}>
                <Ellipsis />
              </button>
            </div>
          </div>
          {!!commit.refs && (
            <div className="ws-refs">
              <RefChips refs={parseRefs(commit.refs, status.remotes.map((r) => r.name))} />
            </div>
          )}
          {body && <MessageBody body={body} />}
          <dl className="ws-facts">
            <div>
              <dt>作者</dt>
              <dd className="selectable">
                <button
                  className="ws-author"
                  title={`只看 ${commit.author} 的提交`}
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
                <dt>提交者</dt>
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
              <dt>时间</dt>
              <dd className="selectable">{fullTime(commit.date)}</dd>
            </div>
            <div>
              <dt>哈希</dt>
              <dd>
                <button
                  className="ws-hash"
                  title={`复制 ${commit.hash}`}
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
                <dt>父提交</dt>
                <dd>
                  {commit.parents.map((hash) => (
                    <button
                      key={hash}
                      className="ws-hash"
                      title={`查看 ${hash}${loaded.has(hash) ? '' : '（读取单个提交）'}`}
                      onClick={() => choose(hash)}
                    >
                      <code>{short(hash)}</code>
                    </button>
                  ))}
                </dd>
              </div>
            )}
          </dl>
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
                    更改的文件
                    <span className="badge">{files.length}</span>
                  </button>
                  <Stat {...total} />
                  <StatBar {...total} />
                  <span className="ws-view-toggle" role="group" aria-label="文件列表显示方式">
                    <button aria-pressed={!tree} title="平铺列表" aria-label="平铺列表" onClick={() => setTree(false)}>
                      <List />
                    </button>
                    <button aria-pressed={tree} title="按目录分组" aria-label="按目录分组" onClick={() => setTree(true)}>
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
              <span>此提交没有文件变化</span>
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
  ...shared
}: Shared & {
  layout: (list: ReactNode, detail: ReactNode) => ReactNode
  /** Branches the commits are limited to (not saved with the filters). */
  scope?: string[]
  setScope?: (names?: string[]) => void
}) {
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
  const choose = (hash: string) => {
    wanted.current = hash
    select(hash)
    setJumpError('')
    if (!hash || list.some((c) => c.hash === hash)) return setSingle(undefined)
    window.nova.run(id, { op: 'commitInfo', rev: hash }).then(
      (c) => {
        // Only the latest request may show: an older answer must not replace a newer pick.
        if (wanted.current === hash) setSingle(c)
      },
      (e) => setJumpError(String(e).replace(/^.*?Error invoking remote method '[^']+': /, '').replace(/^Error: /, '')),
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
  const commit = list.find((c) => c.hash === selected) ?? (single?.hash === selected ? single : undefined) ?? list[0]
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
  const active = (
    [
      ['author', '作者', filters.author],
      ['path', '路径', filters.path],
      ['days', '时间', periods.find((p) => p.value === filters.days && p.value)?.label ?? ''],
      ['current', '范围', filters.current ? '仅当前分支' : ''],
      ['scope', '分支', scope?.length ? `所选 ${scope.length} 个` : ''],
    ] as const
  ).filter(([, , value]) => value)
  const filtered = !!(filters.query || active.length)
  return layout(
    <>
      <form
        className="ws-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          apply(input)
          // A pasted hash opens that commit directly, whichever branch it is on.
          if (looksLikeHash(input.query)) choose(input.query.trim())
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
          aria-label="搜索提交信息"
          placeholder="搜索提交信息，回车确认"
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
          title={filters.current ? '正在只看当前分支，点击恢复所有分支' : '只看当前分支的提交'}
          aria-label="仅当前分支"
          onClick={() => apply({ ...input, current: !filters.current })}
        >
          <GitBranch />
        </button>
        <button
          type="button"
          className="ws-tool"
          aria-pressed={panel || !!active.length}
          aria-expanded={panel}
          title="筛选：作者、路径、时间"
          aria-label="筛选"
          onClick={() => setPanel(!panel)}
        >
          <SlidersHorizontal />
          {!!active.length && <span className="badge accent">{active.length}</span>}
        </button>
        {panel && (
          <div className="ws-filters">
            <label>
              <span>作者</span>
              <input
                value={input.author}
                maxLength={256}
                placeholder="姓名或邮箱的一部分"
                onChange={(e) => setInput({ ...input, author: e.target.value })}
              />
            </label>
            <label>
              <span>路径</span>
              <input
                value={input.path}
                maxLength={4096}
                placeholder="如 src/main 或 README.md"
                onChange={(e) => setInput({ ...input, path: e.target.value })}
              />
            </label>
            <div className="ws-filters-row">
              <Select label="时间范围" value={input.days} options={periods} onChange={(days) => apply({ ...input, days })} />
              <button className="primary">应用</button>
            </div>
          </div>
        )}
      </form>
      {!!active.length && (
        <div className="ws-active-filters">
          {active.map(([key, label, value]) => (
            <span key={key} className="chip" title={`${label}：${value}`}>
              <span>
                {label}：{value}
              </span>
              <button
                aria-label={`清除${label}筛选`}
                title={`清除${label}筛选`}
                onClick={() =>
                  key === 'scope' ? setScope?.(undefined) : apply({ ...filters, [key]: key === 'days' ? 0 : key === 'current' ? false : '' })
                }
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
            全部清除
          </button>
        </div>
      )}
      {jumpError && (
        <div className="ws-note ws-error selectable" role="alert">
          <span>{jumpError}</span>
        </div>
      )}
      <div className="ws-scroll" key={JSON.stringify(filters)}>
        <HistoryRows list={list} selected={commit?.hash} choose={choose} shared={shared} needle={filters.query} />
        {message ||
          (!list.length ? (
            <div className="ws-empty">
              {filtered ? <SearchX aria-hidden="true" /> : <HistoryIcon aria-hidden="true" />}
              <strong>{filtered ? '没有匹配的提交' : '暂无提交'}</strong>
              <span>
                {filtered
                  ? filters.query
                    ? `未找到包含“${filters.query}”的提交信息。`
                    : '没有符合筛选条件的提交。'
                  : '完成第一次提交后会显示在这里。'}
              </span>
              {filtered && (
                <button className="secondary" onClick={() => apply(blank)}>
                  清除搜索和筛选
                </button>
              )}
            </div>
          ) : data?.length === 50 ? (
            <button className="ws-more" onClick={() => update({ ...page, previous: list })}>
              加载更多提交
            </button>
          ) : (
            <div className="ws-end">
              <span>已显示全部 {list.length} 个提交</span>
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
        shared={shared}
        byAuthor={(author) => apply({ ...filters, author })}
      />
    ) : (
      <div className="ws-empty">
        <HistoryIcon aria-hidden="true" />
        <span>{message ? '正在读取历史…' : '选择提交查看详情'}</span>
      </div>
    ),
  )
}
