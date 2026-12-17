import { useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { Copy, GitCommitHorizontal, History as HistoryIcon, Search, SearchX } from 'lucide-react'
import type { Command, Commit, Status } from '../../shared/ipc'
import { commitGraph } from './commitGraph'
import { useRead, WorkspaceDiff, PathLabel, Stat } from './WorkspaceDiff'
import { Avatar, RefChips, type Form, type Option } from './components'
import { fullTime, parseRefs, relativeTime } from './format'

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

/** Menu entries shared by a history row and the commit detail. */
function commitActions({ status, copy, write, prompt }: Shared, c: Commit): Option[] {
  const items: Option[] = [
    ['复制提交哈希', copy(c.hash, '复制提交哈希').run],
    ['复制标题', copy(c.subject, '复制标题').run],
    [
      '在此创建标签…',
      () =>
        prompt({
          title: `为 ${short(c.hash)} 创建标签`,
          fields: [
            '标签名称',
            { label: '标签说明', optional: true, multiline: true, hint: '填写说明会创建附注标签。' },
          ],
          confirm: '创建标签',
          submit: ([name, message]) => void write({ op: 'tagCreate', name, hash: c.hash, message }),
        }),
    ],
  ]
  if (c.hash === status.head && c.parents.length === 1)
    items.push(['撤销此提交（保留更改）', () => void write({ op: 'undoCommit', hash: c.hash }), 'danger'])
  return items
}

function HistoryRows({
  list,
  selected,
  choose,
  shared,
}: {
  list: Commit[]
  selected?: string
  choose: (hash: string) => void
  shared: Shared
}) {
  const graph = useMemo(() => commitGraph(list), [list])
  const remotes = shared.status.remotes.map((r) => r.name)
  const x = (l: number) => 12 + l * 14
  return (
    <div data-list className="ws-history" style={{ minWidth: x(graph.width) + 160 }}>
      {list.map((c, i) => {
        const row = graph.rows[i]
        const cx = x(row.lane)
        const head = c.hash === shared.status.head
        const parents = c.parents.map(short).join(', ') || '无'
        return (
          <button
            key={c.hash}
            className="ws-commit"
            aria-pressed={selected === c.hash}
            data-current={selected === c.hash}
            data-merge={c.parents.length > 1 || undefined}
            title={`${c.subject}\n${c.author} · ${fullTime(c.date)}\n${c.hash}\n父提交 ${parents}`}
            onClick={() => choose(c.hash)}
            onContextMenu={(e) => shared.context(e, commitActions(shared, c))}
          >
            <svg className="ws-graph" aria-hidden="true" style={{ width: x(graph.width) + 2 }} height="44">
              {row.through.map((l) => (
                <path key={l} d={`M${x(l)} 0v44`} stroke={lane(l)} />
              ))}
              {row.incoming && <path d={`M${cx} 0v22`} stroke={lane(row.lane)} />}
              {row.targets.map((l) => (
                <path key={'p' + l} d={`M${cx} 22C${cx} 36 ${x(l)} 30 ${x(l)} 44`} stroke={lane(l)} />
              ))}
              {row.external && <path d={`M${cx} 22v18`} strokeDasharray="3 3" stroke={lane(row.lane)} />}
              <circle
                cx={cx}
                cy={22}
                r={head ? 5.5 : 4.5}
                fill={head ? 'var(--surface)' : lane(row.lane)}
                stroke={lane(row.lane)}
                strokeWidth={head ? 3 : 2}
              />
            </svg>
            <Avatar name={c.author} small />
            <span className="ws-commit-text">
              <span className="ws-commit-title">
                <RefChips refs={parseRefs(c.refs, remotes)} />
                <span className="ws-clip">{c.subject || '（无标题）'}</span>
              </span>
              <small className="ws-clip">
                <code>{short(c.hash)}</code> · {c.author} · {relativeTime(c.date)}
              </small>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function CommitDetail({
  commit,
  loaded,
  choose,
  shared,
}: {
  commit: Commit
  loaded: Set<string>
  choose: (hash: string) => void
  shared: Shared
}) {
  const { id, status, copy, context } = shared
  const { data, message } = useRead(id, status, { op: 'detail', hash: commit.hash })
  const [path, select] = useState('')
  const [subject, ...rest] = (data?.message ?? commit.subject).split('\n')
  const body = rest.join('\n').trim()
  const file = data?.files.find((f) => f.path === path)
  const total = data?.files.reduce(
    (sum, f) => ({
      added: sum.added + Math.max(0, f.added),
      removed: sum.removed + Math.max(0, f.removed),
    }),
    { added: 0, removed: 0 },
  )
  return (
    <>
      <div className="ws-info" tabIndex={0} aria-label="提交详情">
        <div className="ws-subject-row">
          <h2 className="selectable">{subject || '（无标题）'}</h2>
          <button
            title="提交操作"
            aria-label="提交操作"
            onClick={(e) => context(e, commitActions(shared, commit))}
          >
            <GitCommitHorizontal />
          </button>
        </div>
        {!!commit.refs && (
          <div className="ws-refs">
            <RefChips refs={parseRefs(commit.refs, status.remotes.map((r) => r.name))} />
          </div>
        )}
        {body && <div className="ws-body-text selectable">{body}</div>}
        <div className="ws-meta">
          <Avatar name={commit.author} />
          <span className="selectable">
            <strong>{commit.author}</strong>
            <small title={commit.date}>
              {relativeTime(commit.date)} · {fullTime(commit.date)}
            </small>
          </span>
        </div>
        <div className="ws-meta ws-hashes">
          <button className="ws-hash" title={`复制 ${commit.hash}`} onClick={copy(commit.hash, '复制提交哈希').run}>
            <code>{short(commit.hash)}</code>
            <Copy />
          </button>
          {!!commit.parents.length && <small>父提交</small>}
          {commit.parents.map((hash) => (
            <button
              key={hash}
              className="ws-hash"
              title={loaded.has(hash) ? `查看 ${hash}` : `复制 ${hash}`}
              onClick={() => (loaded.has(hash) ? choose(hash) : copy(hash, '复制父提交哈希').run())}
            >
              <code>{short(hash)}</code>
            </button>
          ))}
        </div>
        {message ||
          (data && (
            <>
              <div className="ws-files-head">
                <span>更改的文件</span>
                <span className="badge">{data.files.length}</span>
                {total && <Stat {...total} />}
              </div>
              <div data-list className="ws-files">
                {data.files.map((f) => (
                  <button
                    className="ws-file"
                    key={f.path}
                    data-current={f.path === path}
                    aria-pressed={f.path === path}
                    onClick={() => select(f.path)}
                    onContextMenu={(e) => context(e, [copy(f.path, '复制路径')])}
                  >
                    <b className="st" data-code={f.status}>
                      {f.status}
                    </b>
                    <PathLabel path={f.path} oldPath={f.oldPath} />
                    <Stat added={f.added} removed={f.removed} />
                  </button>
                ))}
              </div>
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
        />
      ) : (
        !!data?.files.length && (
          <div className="ws-empty">
            <GitCommitHorizontal aria-hidden="true" />
            <span>选择文件查看此提交中的差异</span>
          </div>
        )
      )}
    </>
  )
}

export function HistoryView({
  layout,
  ...shared
}: Shared & { layout: (list: ReactNode, detail: ReactNode) => ReactNode }) {
  const { id, status } = shared
  const [input, setInput] = useState('')
  const [page, update] = useState<{ query: string; status: Status; previous: Commit[] }>({
    query: '',
    status,
    previous: [],
  })
  const [selected, choose] = useState('')
  if (page.status !== status) update({ ...page, status, previous: [] })
  const { data, message } = useRead(id, status, {
    op: 'history',
    query: page.query,
    skip: page.previous.length,
  })
  const list = useMemo(
    () => Array.from(new Map([...page.previous, ...(data ?? [])].map((c) => [c.hash, c])).values()),
    [page.previous, data],
  )
  const loaded = useMemo(() => new Set(list.map((c) => c.hash)), [list])
  const commit = list.find((c) => c.hash === selected) ?? list[0]
  return layout(
    <>
      <form
        className="ws-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          update({ query: input.trim(), status, previous: [] })
          choose('')
        }}
      >
        <Search aria-hidden="true" />
        <input
          type="search"
          aria-label="搜索提交信息"
          placeholder="搜索提交信息，回车确认"
          value={input}
          maxLength={256}
          onChange={(e) => {
            setInput(e.target.value)
            if (!e.target.value) update({ query: '', status, previous: [] })
          }}
        />
      </form>
      <div className="ws-scroll" key={page.query}>
        <HistoryRows list={list} selected={commit?.hash} choose={choose} shared={shared} />
        {message ||
          (!list.length ? (
            <div className="ws-empty">
              {page.query ? <SearchX aria-hidden="true" /> : <HistoryIcon aria-hidden="true" />}
              <strong>{page.query ? '没有匹配的提交' : '暂无提交'}</strong>
              <span>{page.query ? `未找到包含“${page.query}”的提交信息。` : '完成第一次提交后会显示在这里。'}</span>
            </div>
          ) : data?.length === 50 ? (
            <button className="ws-more" onClick={() => update({ ...page, previous: list })}>
              加载更多提交
            </button>
          ) : (
            <div className="ws-end">已显示全部 {list.length} 个提交</div>
          ))}
      </div>
    </>,
    commit ? (
      <CommitDetail key={commit.hash} commit={commit} loaded={loaded} choose={choose} shared={shared} />
    ) : (
      <div className="ws-empty">
        <HistoryIcon aria-hidden="true" />
        <span>选择提交查看详情</span>
      </div>
    ),
  )
}
