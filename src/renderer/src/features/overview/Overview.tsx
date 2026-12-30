import { IconAlert, IconBranch, IconCheck, IconChevronDown, IconClose, IconFetch, IconFolder, IconFolderSearch, IconGitCompare, IconMinus, IconMore, IconPlus, IconPull, IconPush, IconRefresh, IconSearch, IconStar, IconTags, IconTurnBack, IconWarn } from '@/icons'
import { type ComponentType, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { type BatchOp, type Filter, groupNames, passes, type Step } from '@shared/batch'
import { members, totals, type Workspace, workspaces } from '@shared/workspaces'
import type { Action, Repo, ScanResult, State, Summary } from '@shared/ipc'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { Dialog, type Form } from '@/ui/Dialog'
import { Ago } from '@/ui/Ago'
import { Avatar } from '@/ui/Avatar'
import { blankMenu, grouped, type Option, type Options, type Popup } from '@/ui/Menu'
import { Select } from '@/ui/Select'
import { tip } from '@/ui/Tooltip'
import { Glass } from '@/ui/Glass'
import { Glide } from '@/ui/Glide'
import { ClearButton } from '@/ui/EmptyState'
import { Skeleton } from '@/ui/Skeleton'
import type { Menu } from '@/git/context'
import { groupPrompt } from '@/git/prompts/group'
import { opName } from '@/git/ops'
import { NoResultsArt, NoRepoArt } from '@/art'
import { useFlip } from '@/motion/flip'
import { useMorph } from '@/motion/morph'
import { useFullTurn } from '@/motion/turn'
import { useBatchStart } from './useBatchStart'

/** The last batch outcome of one repository, shown in its row until the next batch. */
export type BatchResult = { op: BatchOp; state: 'running' | 'ok' | 'failed' | 'skipped'; message?: string }

const filters: [Filter, string][] = [
  ['all', '全部'],
  ['star', '收藏'],
  ['changes', '有改动'],
  ['ahead', '待推送'],
  ['behind', '落后'],
  ['problem', '有问题'],
]
const batchOps: { op: BatchOp; label: string; icon: typeof IconFetch; hint: string }[] = [
  { op: 'fetch', label: 'Fetch', icon: IconFetch, hint: '获取远程更新，不修改工作区' },
  { op: 'pull', label: 'Pull', icon: IconPull, hint: '仅快进拉取；有已跟踪改动或冲突的仓库会跳过' },
  { op: 'push', label: 'Push', icon: IconPush, hint: '只推送已有上游且领先的分支，执行前在系统对话框中逐个列出确认' },
]
/** Within a workspace: starred first, then by name. */
const compare = (a: Repo, b: Repo) => Number(b.star) - Number(a.star) || a.name.localeCompare(b.name, 'zh-CN')

type Props = {
  state: State
  current: string
  summaries: Record<string, Summary>
  errors: Record<string, string>
  loading: boolean
  /** Re-reads the given repositories, or all of them when none is given. Resolves once they are read. */
  reload: (ids?: readonly string[]) => Promise<unknown>
  results: Record<string, BatchResult>
  running: Record<string, string>
  /** Of those, the ones under way; a repository whose command still checks or asks is not shown as busy. */
  active: Record<string, string>
  runBatch: (op: BatchOp, steps: Step[]) => void
  onError: (message: string) => void
  cancel: (ids: string[]) => void
  manage: (a: Action) => void
  prompt: (f: Form) => void
  open: (id: string) => void
  openWorkspace: (key: string) => void
  /** Opens the menu of one workspace at its heading. */
  workspaceMenu: (e: MouseEvent, ws: Workspace) => void
  newWorkspace: () => void
  menu: Menu
  /** Puts up a menu as it is: the one for a right click on blank space. */
  popup: (popup: Popup) => void
  /** The ways to add a repository. */
  add: { short: string; icon: ComponentType; run: () => void }[]
  /** Opens the menu of one repository at its row or button. */
  more: (e: MouseEvent, repo: Repo) => void
  /** Absent where the overview is the home page: there is nothing to go back to. */
  close?: () => void
}

/**
 * Every registered repository on one page, under the workspace it is in: branch, changes, ahead/behind and last fetch, with
 * filters and safe batch Fetch, Pull and Push. Pull and Push list what they will do and wait for
 * a confirmation; one repository failing never stops the others.
 */
export function Overview(p: Props) {
  const t = useTx()
  const morph = useMorph()
  const rows = useRef<HTMLTableSectionElement>(null)
  // Rows that a filter or a sort adds, drops or moves do so visibly.
  useFlip(rows)
  const { turning, onAnimationIteration } = useFullTurn(p.loading)
  const tp = useTxPrimary()
  const [filter, setFilter] = useState<Filter>('all')
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const [picked, pick] = useState<Set<string>>(new Set())
  // Repositories whose failed read is being tried again; only their own row waits.
  const [retrying, setRetrying] = useState<Set<string>>(new Set())
  const hasRepos = p.state.repos.length > 0
  const missing = p.state.missing
  const groups = useMemo(() => groupNames(p.state.repos), [p.state.repos])
  const failed = (id: string) => p.results[id]?.state === 'failed' || !!p.errors[id]
  const spaces = useMemo(() => workspaces(p.state.repos), [p.state.repos])
  const scoped = useMemo(
    () =>
      spaces
        .filter((ws) => !group || (group === '\0' ? !ws.key : ws.key === group))
        .flatMap((ws) => ws.repos.slice().sort(compare))
        .filter((r) => {
          const q = query.trim().toLowerCase()
          return !q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q) || !!r.group?.toLowerCase().includes(q)
        }),
    [spaces, group, query],
  )
  const shown = scoped.filter((r) => passes(filter, r, p.summaries[r.id], failed(r.id), missing.includes(r.id)))
  const count = (f: Filter) =>
    scoped.filter((r) => passes(f, r, p.summaries[r.id], failed(r.id), missing.includes(r.id))).length
  /** The workspaces that have a row to show, each with those rows. */
  const sections = spaces.flatMap((ws) => {
    const rowsOf = shown.filter((r) => ws.repos.includes(r))
    return rowsOf.length ? [{ ws, rows: rowsOf }] : []
  })
  // Selections follow the list: a repository that left it, or is filtered out, is not acted on.
  const selected = shown.filter((r) => picked.has(r.id))
  const allPicked = shown.length > 0 && selected.length === shown.length
  const runningIds = Object.keys(p.results).filter((id) => p.results[id].state === 'running')
  useEffect(() => {
    const ids = new Set(p.state.repos.map((r) => r.id))
    pick((prev) => (Array.from(prev).every((id) => ids.has(id)) ? prev : new Set(Array.from(prev).filter((id) => ids.has(id)))))
  }, [p.state.repos])
  // Repositories whose read failed and that still are on the list: what "retry" re-reads.
  const failedIds = p.state.repos.filter((r) => p.errors[r.id] && !missing.includes(r.id)).map((r) => r.id)
  /** Re-reads the given repositories; each row waits on its own, and nothing else does. */
  async function reread(ids: readonly string[]) {
    setRetrying((prev) => new Set([...prev, ...ids]))
    try {
      await p.reload(ids)
    } finally {
      setRetrying((prev) => {
        const next = new Set(prev)
        for (const id of ids) next.delete(id)
        return next
      })
    }
  }
  const { start, dialog } = useBatchStart({ ...p, missing })
  /** The ways to add repositories, as the button at the head and the page's blank space offer them. */
  const adds = (): Options => [
    ...p.add.map(({ short, run }): Option => [short, run]),
    '-',
    ['扫描文件夹，批量添加…', () => p.manage({ op: 'scan' })],
    '-',
    ['新建工作空间…', p.newWorkspace],
  ]
  const blankItems = () =>
    grouped(
      adds(),
      hasRepos && !p.loading ? [['刷新', () => void p.reload()]] : [],
      selected.length ? [['取消选择', () => pick(new Set())]] : [],
      p.close ? [['关闭总览', p.close]] : [],
    )
  return (
    <section className="overview" aria-label={t('工作空间总览')} data-glass="thick" onContextMenu={blankMenu(p.popup, blankItems)}>
      <Glass />
      <div className="ov-page">
        <header className="ov-head ov-hero">
          <h2>
            <T>工作空间总览</T>
          </h2>
          <div className="ov-adds">
            {/* With no repository yet, each way has its button in the middle of the page. */}
            {hasRepos && (
              <button
                className="secondary"
                aria-haspopup="menu"
                onClick={(e) => p.menu(e, adds())}
              >
                <IconPlus />
                <T>添加仓库</T>
                <IconChevronDown aria-hidden="true" />
              </button>
            )}
            {(hasRepos || p.close) && (
              <div className="tray">
                {hasRepos && (
                  <button
                    className="ov-icon"
                    aria-label={t('刷新')}
                    {...tip(t('重新读取所有仓库的状态'))}
                    onClick={() => void p.reload()}
                    disabled={p.loading}
                  >
                    <IconRefresh className={turning ? 'spin' : undefined} onAnimationIteration={onAnimationIteration} />
                  </button>
                )}
                {p.close && (
                  <button className="ov-icon" {...tip(t('关闭总览'))} aria-label={t('关闭总览')} onClick={p.close}>
                    <IconClose />
                  </button>
                )}
              </div>
            )}
          </div>
        </header>
        {hasRepos && (
          <div className="ov-bar">
            <Glide className="ov-filters" chosen=".ov-chip[aria-pressed='true']" role="toolbar" aria-label={t('筛选')}>
              {filters.map(([f, label]) => {
                const n = count(f)
                if (!n && f !== 'all' && f !== filter) return null
                return (
                  <button key={f} className="ov-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    <span className="ov-baseline">
                      <T>{label}</T>
                      {!!n && <span className="ov-count">{n}</span>}
                    </span>
                  </button>
                )
              })}
              {!!groups.length && (
                <Select
                  className="ov-group"
                  label="按工作空间筛选"
                  value={group}
                  options={[{ value: '', label: '所有工作空间' }, { value: '\0', label: '默认' }, ...groups.map((g) => ({ value: g, label: g }))]}
                  onChange={setGroup}
                />
              )}
            </Glide>
            <div className="ov-search">
              <IconSearch aria-hidden="true" />
              <input
                ref={search}
                type="search"
                aria-label={t('搜索仓库、路径或工作空间')}
                placeholder={tp('搜索仓库、路径或工作空间')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
        )}
        <div className="ov-card">
          <div className="ov-scroll">
            {shown.length ? (
              <table className="ov-table">
                <caption className="sr-only">
                  <T>工作空间总览</T>
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="ov-check">
                      <input
                        type="checkbox"
                        aria-label={t('全选当前列表')}
                        checked={allPicked}
                        ref={(el) => {
                          if (el) el.indeterminate = !allPicked && !!selected.length
                        }}
                        onChange={() => pick(allPicked ? new Set() : new Set(shown.map((r) => r.id)))}
                      />
                    </th>
                    <th scope="col">
                      <T>仓库</T>
                    </th>
                    <th scope="col" className="ov-branch">
                      <T>分支</T>
                    </th>
                    <th scope="col" className="ov-num ov-changes">
                      <T>改动</T>
                    </th>
                    <th scope="col" className="ov-num ov-tracking">
                      <T>同步</T>
                    </th>
                    <th scope="col" className="ov-time">
                      <T>上次 Fetch</T>
                    </th>
                    <th scope="col" className="ov-status">
                      <T>状态</T>
                    </th>
                    <th scope="col" className="ov-open" aria-label={t('操作')} />
                  </tr>
                </thead>
                <tbody ref={rows}>
                  {sections.flatMap(({ ws, rows: list }) => [
                    <WorkspaceRow
                      key={'ws:' + ws.key}
                      ws={ws}
                      repos={members(ws.repos, p.state.repos)}
                      summaries={p.summaries}
                      picked={list.filter((r) => picked.has(r.id)).length}
                      total={list.length}
                      toggle={() =>
                        pick((prev) => {
                          const next = new Set(prev)
                          const all = list.every((r) => next.has(r.id))
                          for (const r of list)
                            if (all) next.delete(r.id)
                            else next.add(r.id)
                          return next
                        })
                      }
                      open={() => p.openWorkspace(ws.key)}
                      more={(e) => p.workspaceMenu(e, ws)}
                    />,
                    ...list.map((r) => (
                      <Row
                        key={r.id}
                        repo={r}
                        current={r.id === p.current}
                        summary={p.summaries[r.id]}
                        error={p.errors[r.id]}
                        missing={missing.includes(r.id)}
                        result={p.results[r.id]}
                        running={p.active[r.id]}
                        picked={picked.has(r.id)}
                        toggle={() =>
                          pick((prev) => {
                            const next = new Set(prev)
                            if (!next.delete(r.id)) next.add(r.id)
                            return next
                          })
                        }
                        open={() => p.open(r.id)}
                        retry={(op) => void start(op, [r])}
                        retrying={retrying.has(r.id)}
                        reread={() => void reread([r.id])}
                        locate={() => p.manage({ op: 'locate', id: r.id })}
                        more={(e) => p.more(e, r)}
                      />
                    )),
                  ])}
                </tbody>
              </table>
            ) : (
              // Opens its room when it appears, and closes it when the list comes back.
              <div className="ov-empty" ref={morph}>
                {hasRepos ? (
                  <>
                    <NoResultsArt />
                    <strong>
                      <T>没有符合筛选条件的仓库</T>
                    </strong>
                    {/* One way out for each, so that dropping the filter keeps what was typed. */}
                    <div className="ov-ways">
                      {!!query && <ClearButton field={search} clear={() => setQuery('')} />}
                      {(filter !== 'all' || !!group) && (
                        <ClearButton
                          label="清除筛选"
                          field={search}
                          clear={() => {
                            setFilter('all')
                            setGroup('')
                          }}
                        />
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <NoRepoArt />
                    <strong>
                      <T>还没有仓库</T>
                    </strong>
                    <span>
                      <T>扫描一个存放项目的文件夹，可以一次添加其中所有的 Git 仓库。</T>
                    </span>
                    {/* Scanning is the one way that adds many at once, so it leads; the others follow as they do in the head. */}
                    <div className="ov-ways">
                      <button className="primary" onClick={() => p.manage({ op: 'scan' })}>
                        <IconFolderSearch />
                        <T>扫描添加</T>
                      </button>
                      {p.add.map(({ short, icon: Icon, run }) => (
                        <button key={short} onClick={run}>
                          <Icon />
                          <T>{short}</T>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          {/* The toolbar grows below the list, keeping the checkboxes in place as selection changes. */}
          {(selected.length > 0 || runningIds.length > 0 || failedIds.length > 0) && (
            <div className="ov-actions" data-mark="batch" role="toolbar" aria-label={t('批量操作')}>
              {!!failedIds.length && (
                <button
                  {...tip(t('重新读取这些仓库的状态'))}
                  disabled={failedIds.some((id) => retrying.has(id))}
                  onClick={() => void reread(failedIds)}
                >
                  <IconRefresh className={failedIds.some((id) => retrying.has(id)) ? 'spin' : undefined} />
                  <T vars={{ count: failedIds.length }}>{'重试全部失败项（{count}）'}</T>
                </button>
              )}
              {!!selected.length && (
                <>
                  <span className="ov-scope" aria-live="polite">
                    <T vars={{ count: selected.length }}>{'已选 {count} 个'}</T>
                  </span>
                  {batchOps.map(({ op, label, icon: Icon, hint }) => (
                    <button key={op} {...tip(t(hint))} disabled={p.loading} onClick={() => void start(op, selected)}>
                      <Icon />
                      {label}
                    </button>
                  ))}
                  <button
                    {...tip(t('把选中的仓库移到一个工作空间；留空则回到默认工作空间'))}
                    onClick={() => groupPrompt(p.prompt, p.manage, selected, p.state.repos)}
                  >
                    <IconTags />
                    <T>移到工作空间…</T>
                  </button>
                </>
              )}
              {!!runningIds.length && (
                <button ref={morph} onClick={() => p.cancel(runningIds)}>
                  <IconClose />
                  <T vars={{ count: runningIds.length }}>{'取消批量操作（{count}）'}</T>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {dialog}
    </section>
  )
}

/** The heading of a workspace: what its repositories add up to; a click opens it. */
function WorkspaceRow({
  ws,
  repos,
  summaries,
  picked,
  total,
  toggle,
  open,
  more,
}: {
  ws: Workspace
  repos: Repo[]
  summaries: Record<string, Summary>
  picked: number
  total: number
  toggle: () => void
  open: () => void
  more: (e: MouseEvent) => void
}) {
  const t = useTx()
  const sum = totals(repos, (id) => summaries[id])
  const name = ws.key || t('默认')
  return (
    <tr className="ov-ws" onClick={(e) => !(e.target as Element).closest('button, .ov-check') && open()} onContextMenu={more}>
      <td className="ov-check">
        <input
          type="checkbox"
          aria-label={t('选择 {name}', { name })}
          checked={picked === total}
          ref={(el) => {
            if (el) el.indeterminate = picked > 0 && picked < total
          }}
          onChange={toggle}
        />
      </td>
      <th scope="rowgroup" className="ov-repo">
        <div>
          <IconFolder aria-hidden="true" />
          <span className="ov-baseline">
            <button type="button" className="ov-name" {...tip(t('打开此工作空间'))} onClick={open}>
              <strong>{name}</strong>
            </button>
            <span className="ov-faint">
              <T vars={{ count: repos.length }}>{'{count} 个仓库'}</T>
            </span>
          </span>
        </div>
      </th>
      <td>
        {sum.branches.length === 1 ? (
          <span className="chip" data-kind="local">
            <IconBranch />
            <span>{sum.branches[0]}</span>
          </span>
        ) : (
          sum.branches.length > 1 && (
            <span className="ov-faint" {...tip(sum.branches.join('\n'))}>
              <T vars={{ count: sum.branches.length }}>{'{count} 个分支'}</T>
            </span>
          )
        )}
      </td>
      <td className="ov-num">{sum.changes ? <span className="ov-changed">{sum.changes}</span> : <span className="ov-faint">0</span>}</td>
      <td className="ov-num ov-tracking">
        <span className="ov-sync">
          {!!sum.ahead && <span data-dir="ahead">↑{sum.ahead}</span>}
          {!!sum.behind && <span data-dir="behind">↓{sum.behind}</span>}
        </span>
      </td>
      <td className="ov-time">{!!sum.fetched && <Ago date={new Date(sum.fetched).toISOString()} />}</td>
      <td className="ov-status">
        {sum.conflicts ? (
          <span className="ov-state" data-tone="error">
            <IconAlert />
            <T vars={{ count: sum.conflicts }}>{'{count} 个冲突'}</T>
          </span>
        ) : sum.changed ? (
          <span className="ov-state">
            <span className="dot" aria-hidden="true" />
            <T vars={{ count: sum.changed }}>{'{count} 个仓库有改动'}</T>
          </span>
        ) : (
          sum.read === repos.length && (
            <span className="ov-state" data-tone="ok">
              <IconCheck />
              <T>干净</T>
            </span>
          )
        )}
      </td>
      <td className="ov-open">
        <button type="button" aria-label={t('{name} 更多操作', { name })} aria-haspopup="menu" onClick={more}>
          <IconMore />
        </button>
      </td>
    </tr>
  )
}

function Row({
  repo,
  current,
  summary: s,
  error,
  missing,
  result,
  running,
  picked,
  toggle,
  open,
  retry,
  retrying,
  reread,
  locate,
  more,
}: {
  repo: Repo
  current: boolean
  summary?: Summary
  error?: string
  missing: boolean
  result?: BatchResult
  running?: string
  picked: boolean
  toggle: () => void
  open: () => void
  retry: (op: BatchOp) => void
  /** Whether the read of this repository is being tried again. */
  retrying: boolean
  reread: () => void
  locate: () => void
  more: (e: MouseEvent) => void
}) {
  const t = useTx()
  let status: ReactNode
  if (running || result?.state === 'running')
    status = (
      <span className="ov-state" data-tone="running">
        <span className="task-dot" aria-hidden="true" />
        <T vars={{ op: running ?? opName(result!.op) }}>{'{op}中'}</T>
      </span>
    )
  else if (missing)
    status = (
      <span className="ov-state" data-tone="error">
        <IconWarn />
        <T>目录已移动或删除</T>
        <button className="link" onClick={locate}>
          <T>重新定位</T>
        </button>
      </span>
    )
  else if (result?.state === 'failed')
    status = (
      <span className="ov-state" data-tone="error" {...tip(result.message)}>
        <IconAlert />
        <span className="ov-msg">
          <T vars={{ op: opName(result.op), message: result.message ?? '' }}>{'{op} 失败：{message}'}</T>
        </span>
        <button className="link" onClick={() => retry(result.op)}>
          <IconTurnBack />
          <T>重试</T>
        </button>
      </span>
    )
  else if (error)
    status = (
      <span className="ov-state" data-tone="error" {...tip(error)}>
        <IconAlert />
        <span className="ov-msg">{error}</span>
        <button
          className="link"
          disabled={retrying}
          aria-busy={retrying || undefined}
          aria-label={t('重试读取 {name}', { name: repo.name })}
          onClick={reread}
        >
          <IconRefresh className={retrying ? 'spin' : undefined} />
          <T>重试</T>
        </button>
      </span>
    )
  else if (result?.state === 'ok')
    status = (
      <span className="ov-state" data-tone="ok">
        <IconCheck />
        <T vars={{ op: opName(result.op) }}>{'{op} 完成'}</T>
      </span>
    )
  else if (result?.state === 'skipped')
    status = (
      <span className="ov-state" {...tip(result.message)}>
        <IconMinus />
        <span className="ov-msg">
          <T vars={{ op: opName(result.op), message: result.message ?? '' }}>{'跳过 {op}：{message}'}</T>
        </span>
      </span>
    )
  else if (s?.conflicts)
    status = (
      <span className="ov-state" data-tone="error">
        <IconAlert />
        <T vars={{ count: s.conflicts }}>{'{count} 个冲突'}</T>
      </span>
    )
  else if (s && (s.changes || s.ahead || s.behind))
    status = (
      <span className="ov-state">
        {/* Each kind has its own shape: not the colour alone tells them apart. */}
        {s.ahead && s.behind ? (
          <IconGitCompare aria-hidden="true" />
        ) : s.behind ? (
          <IconPull aria-hidden="true" />
        ) : s.changes ? (
          <span className="dot" aria-hidden="true" />
        ) : (
          <IconPush aria-hidden="true" />
        )}
        <T>{s.ahead && s.behind ? '已与上游分叉' : s.behind ? '可以拉取' : s.changes ? '有未提交的更改' : '可以推送'}</T>
      </span>
    )
  else if (s)
    status = (
      <span className="ov-state" data-tone="ok">
        <IconCheck />
        <T>干净</T>
      </span>
    )
  return (
    // A click anywhere on the row opens it, as in a list of projects; its own controls keep theirs.
    <tr
      data-current={current || undefined}
      data-picked={picked || undefined}
      onClick={(e) => !missing && !(e.target as Element).closest('button, .ov-check') && open()}
      onContextMenu={more}
    >
      <td className="ov-check">
        <input type="checkbox" aria-label={t('选择 {name}', { name: repo.name })} checked={picked} onChange={toggle} />
      </td>
      <td className="ov-repo" role="rowheader">
        <div>
          <Avatar name={repo.name} tile />
          <span className="ov-id">
            <span className="ov-line">
              <button
                type="button"
                className="ov-name"
                {...tip(current ? t('回到工作台') : t('打开此仓库'))}
                aria-label={t('打开 {name}', { name: repo.name })}
                disabled={missing}
                onClick={open}
              >
                <strong data-name-of={repo.id}>{repo.name}</strong>
              </button>
              {repo.star && <IconStar className="star" fill="currentColor" aria-label={t('已收藏')} />}
              {current && (
                <span className="badge">
                  <T>当前</T>
                </span>
              )}
            </span>
            <small {...tip(repo.path)}>{repo.path}</small>
          </span>
        </div>
      </td>
      <td>
        {s ? (
          <span
            className="chip"
            data-kind="local"
            {...tip(s.upstream ? t('上游 {upstream}', { upstream: s.upstream }) : t('没有上游分支'))}
          >
            <IconBranch />
            <span>
              {s.detached ? (
                <T vars={{ hash: s.head?.slice(0, 7) ?? '' }}>{'分离于 {hash}'}</T>
              ) : s.branch ? (
                s.branch
              ) : (
                <T>未提交</T>
              )}
            </span>
          </span>
        ) : (
          // Still being read: a placeholder the height of the branch chip, with the text kept for screen readers.
          missing || error ? (
            <span className="ov-faint">—</span>
          ) : (
            <span className="ov-loading">
              <span className="sr-only">
                <T>读取中…</T>
              </span>
              <span aria-hidden="true">
                <Skeleton lines={1} />
              </span>
            </span>
          )
        )}
      </td>
      <td className="ov-num">
        {s && (s.changes ? <span className="ov-changed">{s.changes}</span> : <span className="ov-faint">0</span>)}
      </td>
      <td className="ov-num ov-tracking">
        {s && (s.ahead || s.behind) ? (
          <span className="ov-sync">
            {!!s.ahead && (
              <span data-dir="ahead" {...tip(t('领先上游 {count} 个提交', { count: s.ahead }))}>
                ↑{s.ahead}
              </span>
            )}
            {!!s.behind && (
              <span data-dir="behind" {...tip(t('落后上游 {count} 个提交', { count: s.behind }))}>
                ↓{s.behind}
              </span>
            )}
          </span>
        ) : (
          s && (
            <span className="ov-faint">
              {s.upstream ? <T>已同步</T> : <T>无上游</T>}
            </span>
          )
        )}
      </td>
      <td className="ov-time">
        {s?.fetched ? <Ago date={new Date(s.fetched).toISOString()} /> : s && <span className="ov-faint"><T>从未</T></span>}
      </td>
      <td className="ov-status">{status}</td>
      <td className="ov-open">
        <button type="button" aria-label={t('{name} 更多操作', { name: repo.name })} aria-haspopup="menu" onClick={more}>
          <IconMore />
        </button>
      </td>
    </tr>
  )
}

/**
 * Repositories a folder scan found, to tick and add in one go. Ones already in the list are
 * shown but cannot be ticked. Nothing is added until the user confirms.
 */
export function ScanDialog({
  scan,
  groups,
  close,
  add,
  into = '',
}: {
  scan: ScanResult
  groups: Repo[]
  /** The workspace the repositories are offered to. */
  into?: string
  close: () => void
  add: (paths: [string, ...string[]], group: string) => void
}) {
  const fresh = scan.found.filter((f) => !f.known)
  const [picked, pick] = useState(() => new Set(fresh.map((f) => f.path)))
  const [group, setGroup] = useState(into)
  const names = groupNames(groups)
  const list = Array.from(picked)
  const badGroup = group.trim().length > 40
  const known = scan.found.length - fresh.length
  return (
    <Dialog title="扫描添加仓库" close={close}>
      <div className="pad ov-confirm ov-scan">
        <p>
          <span className="selectable ov-path">{scan.root}</span>
          <br />
          {known ? (
            <T vars={{ count: scan.found.length, known }}>{'找到 {count} 个仓库，其中 {known} 个已在列表中。'}</T>
          ) : (
            <T vars={{ count: scan.found.length }}>{'找到 {count} 个仓库。'}</T>
          )}
          {scan.partial && (
            <>
              {' '}
              <T>文件夹太多，只扫描了一部分；可以选更深一层的目录再扫描。</T>
            </>
          )}
        </p>
        {fresh.length ? (
          <>
            <label className="ov-all">
              <input
                type="checkbox"
                checked={picked.size === fresh.length}
                ref={(el) => {
                  if (el) el.indeterminate = picked.size > 0 && picked.size < fresh.length
                }}
                onChange={() => pick(picked.size === fresh.length ? new Set() : new Set(fresh.map((f) => f.path)))}
              />
              <T vars={{ picked: picked.size, total: fresh.length }}>{'全选（{picked}/{total}）'}</T>
            </label>
            <ul className="ov-plan ov-found">
              {scan.found.map((f) => (
                <li key={f.path}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={f.known}
                      checked={f.known || picked.has(f.path)}
                      onChange={() =>
                        pick((prev) => {
                          const next = new Set(prev)
                          if (!next.delete(f.path)) next.add(f.path)
                          return next
                        })
                      }
                    />
                    <strong>{f.name}</strong>
                    <span {...tip(f.path)}>{f.known ? <T>已在列表中</T> : f.path}</span>
                  </label>
                </li>
              ))}
            </ul>
            <label className="ov-field">
              <span>
                <T>放入工作空间</T> <small>
                  <T>（可选）</T>
                </small>
              </span>
              <input
                list="ov-groups"
                value={group}
                maxLength={60}
                aria-invalid={badGroup || undefined}
                onChange={(e) => setGroup(e.target.value)}
              />
              <datalist id="ov-groups">
                {names.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
              <small className={badGroup ? 'field-error' : undefined}>
                {badGroup ? <T>最多 40 个字符</T> : <T>Git 可能执行仓库中的钩子和过滤器，请只添加可信的仓库。</T>}
              </small>
            </label>
          </>
        ) : (
          <p className="ov-faint">
            {scan.found.length ? <T>找到的仓库都已在列表中。</T> : <T>没有找到 Git 仓库。</T>}
          </p>
        )}
        <footer>
          <button type="button" className="secondary" onClick={close}>
            {fresh.length ? <T>取消</T> : <T>关闭</T>}
          </button>
          {!!fresh.length && (
            <button
              type="button"
              className="primary"
              disabled={!list.length || badGroup}
              onClick={() => add(list as [string, ...string[]], group.trim())}
            >
              <T vars={{ count: list.length }}>{'添加 {count} 个仓库'}</T>
            </button>
          )}
        </footer>
      </div>
    </Dialog>
  )
}
