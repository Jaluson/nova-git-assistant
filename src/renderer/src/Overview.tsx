import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Check,
  CircleAlert,
  CloudDownload,
  FolderSearch,
  GitBranch,
  LayoutGrid,
  Minus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Tags,
  TriangleAlert,
  X,
} from 'lucide-react'
import type { Action, Repo, ScanResult, State, Summary } from '../../shared/ipc'
import { groupNames, passes, planBatch, type BatchOp, type Filter, type Step } from '../../shared/batch'
import { Dialog, type Form } from './components'
import { Ago } from './Ago'
import { opName } from './ops'
import { errorText } from './session'
import { T, useTx, useTxPrimary } from './i18n'
import './multi.css'

const api = window.nova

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
const batchOps: { op: BatchOp; label: string; icon: typeof CloudDownload; hint: string }[] = [
  { op: 'fetch', label: 'Fetch', icon: CloudDownload, hint: '获取远程更新，不修改工作区' },
  { op: 'pull', label: 'Pull', icon: ArrowDownToLine, hint: '仅快进拉取；有已跟踪改动或冲突的仓库会跳过' },
  { op: 'push', label: 'Push', icon: ArrowUpFromLine, hint: '只推送已有上游且领先的分支，执行前在系统对话框中逐个列出确认' },
]
/** Sort key: starred first, then by group (ungrouped last), then by name. */
const order = (r: Repo) => [r.star ? 0 : 1, r.group ? 0 : 1, r.group ?? '', r.name.toLowerCase()] as const
function compare(a: Repo, b: Repo) {
  const x = order(a)
  const y = order(b)
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return String(x[i]).localeCompare(String(y[i]), 'zh-CN')
  return 0
}

type Props = {
  state: State
  current: string
  summaries: Record<string, Summary>
  errors: Record<string, string>
  loading: boolean
  reload: () => void
  results: Record<string, BatchResult>
  running: Record<string, string>
  fetched: Record<string, number>
  runBatch: (op: BatchOp, steps: Step[]) => void
  onError: (message: string) => void
  cancel: (ids: string[]) => void
  manage: (a: Action) => void
  prompt: (f: Form) => void
  open: (id: string) => void
  close: () => void
}

/**
 * Every registered repository on one page: branch, changes, ahead/behind and last fetch, with
 * filters and safe batch Fetch, Pull and Push. Pull and Push list what they will do and wait for
 * a confirmation; one repository failing never stops the others.
 */
export function Overview(p: Props) {
  const t = useTx()
  const tp = useTxPrimary()
  const [filter, setFilter] = useState<Filter>('all')
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const [picked, pick] = useState<Set<string>>(new Set())
  const [asking, ask] = useState<{ op: BatchOp; steps: Step[] }>()
  const missing = p.state.missing
  const groups = useMemo(() => groupNames(p.state.repos), [p.state.repos])
  const failed = (id: string) => p.results[id]?.state === 'failed' || !!p.errors[id]
  const scoped = useMemo(
    () =>
      [...p.state.repos]
        .sort(compare)
        .filter((r) => !group || (group === '\0' ? !r.group : r.group === group))
        .filter((r) => {
          const q = query.trim().toLowerCase()
          return !q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q) || !!r.group?.toLowerCase().includes(q)
        }),
    [p.state.repos, group, query],
  )
  const shown = scoped.filter((r) => passes(filter, r, p.summaries[r.id], failed(r.id), missing.includes(r.id)))
  const count = (f: Filter) =>
    scoped.filter((r) => passes(f, r, p.summaries[r.id], failed(r.id), missing.includes(r.id))).length
  // Selections follow the list: a repository that left it, or is filtered out, is not acted on.
  const selected = shown.filter((r) => picked.has(r.id))
  const targets = selected.length ? selected : shown
  const runningIds = Object.keys(p.results).filter((id) => p.results[id].state === 'running')
  useEffect(() => {
    const ids = new Set(p.state.repos.map((r) => r.id))
    pick((prev) => (Array.from(prev).every((id) => ids.has(id)) ? prev : new Set(Array.from(prev).filter((id) => ids.has(id)))))
  }, [p.state.repos])
  async function start(op: BatchOp, repos: Repo[]) {
    const steps = planBatch(op, repos, p.summaries, missing, p.running)
    // Fetch only reads from remotes; Pull and Push change branches, so they show their plan first.
    if (op === 'fetch' || !steps.some((s) => s.command)) return p.runBatch(op, steps)
    if (op === 'pull') return ask({ op, steps })
    // Push: the main process lists every branch and target in one system dialog and approves them.
    const go = steps.filter((s) => s.command)
    let approved: string[]
    try {
      approved = await api.approvePush(go.map((s) => ({ id: s.repo.id, remote: (s.command as { remote: string }).remote })))
    } catch (e) {
      const message = errorText(e)
      if (message !== '操作已取消') p.onError(message)
      return
    }
    p.runBatch(
      op,
      steps.map((s) => (s.command && !approved.includes(s.repo.id) ? { repo: s.repo, skip: '状态已变化，未推送' } : s)),
    )
  }
  const totals = {
    changes: count('changes'),
    ahead: count('ahead'),
    behind: count('behind'),
  }
  const allPicked = shown.length > 0 && shown.every((r) => picked.has(r.id))
  return (
    <section className="overview" aria-label={t('仓库总览')}>
      <header className="ov-head">
        <span className="ov-icon" aria-hidden="true">
          <LayoutGrid />
        </span>
        <div className="ov-title">
          <h2>
            <T>仓库总览</T>
          </h2>
          <small>
            <T vars={{ repos: p.state.repos.length, changes: totals.changes, ahead: totals.ahead, behind: totals.behind }}>
              {'{repos} 个仓库 · {changes} 个有改动 · {ahead} 个待推送 · {behind} 个落后'}
            </T>
          </small>
        </div>
        <div className="ov-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label={t('搜索仓库、路径或分组')}
            placeholder={tp('搜索仓库、路径或分组')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button className="secondary" title={t('重新读取所有仓库的状态')} onClick={p.reload} disabled={p.loading}>
          <RefreshCw className={p.loading ? 'spin' : undefined} />
          <T>刷新</T>
        </button>
        <button
          className="secondary"
          title={t('选择一个父目录，找出其中的 Git 仓库并批量添加')}
          onClick={() => p.manage({ op: 'scan' })}
        >
          <FolderSearch />
          <T>扫描添加</T>
        </button>
        <button title={t('关闭总览')} aria-label={t('关闭总览')} onClick={p.close}>
          <X />
        </button>
      </header>
      <div className="ov-filters" role="toolbar" aria-label={t('筛选')}>
        {filters.map(([f, label]) => (
          <button key={f} className="ov-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            <T>{label}</T>
            <span className="ov-count">{count(f)}</span>
          </button>
        ))}
        {!!groups.length && (
          <select className="ov-group" aria-label={t('按分组筛选')} value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">{t('所有分组')}</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
            <option value={'\0'}>{t('未分组')}</option>
          </select>
        )}
      </div>
      <div className="ov-actions" role="toolbar" aria-label={t('批量操作')}>
        <span className="ov-scope">
          {selected.length ? (
            <T vars={{ count: selected.length }}>{'已选 {count} 个'}</T>
          ) : (
            <T vars={{ count: shown.length }}>{'对当前列表 {count} 个'}</T>
          )}
        </span>
        {batchOps.map(({ op, label, icon: Icon, hint }) => (
          <button
            key={op}
            className="secondary"
            title={t(hint)}
            disabled={!targets.length || p.loading}
            onClick={() => void start(op, targets)}
          >
            <Icon />
            {label}
          </button>
        ))}
        <button
          className="secondary"
          disabled={!selected.length}
          title={t('把选中的仓库放进一个分组；留空则移出分组')}
          onClick={() => groupPrompt(p.prompt, p.manage, selected, p.state.repos)}
        >
          <Tags />
          <T>分组…</T>
        </button>
        <div className="spacer" />
        {!!runningIds.length && (
          <button className="secondary" onClick={() => p.cancel(runningIds)}>
            <X />
            <T vars={{ count: runningIds.length }}>{'取消批量操作（{count}）'}</T>
          </button>
        )}
      </div>
      <div className="ov-scroll">
        {shown.length ? (
          <table className="ov-table">
            <thead>
              <tr>
                <th className="ov-check">
                  <input
                    type="checkbox"
                    aria-label={t('全选当前列表')}
                    checked={allPicked}
                    ref={(el) => {
                      if (el) el.indeterminate = !allPicked && shown.some((r) => picked.has(r.id))
                    }}
                    onChange={() => pick(allPicked ? new Set() : new Set(shown.map((r) => r.id)))}
                  />
                </th>
                <th>
                  <T>仓库</T>
                </th>
                <th>
                  <T>分支</T>
                </th>
                <th className="ov-num">
                  <T>改动</T>
                </th>
                <th className="ov-num">
                  <T>同步</T>
                </th>
                <th>
                  <T>上次 Fetch</T>
                </th>
                <th>
                  <T>状态</T>
                </th>
                <th aria-label={t('操作')} />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <Row
                  key={r.id}
                  repo={r}
                  current={r.id === p.current}
                  summary={p.summaries[r.id]}
                  error={p.errors[r.id]}
                  missing={missing.includes(r.id)}
                  result={p.results[r.id]}
                  running={p.running[r.id]}
                  fetched={Math.max(p.summaries[r.id]?.fetched ?? 0, p.fetched[r.id] ?? 0)}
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
                  locate={() => p.manage({ op: 'locate', id: r.id })}
                />
              ))}
            </tbody>
          </table>
        ) : (
          <div className="ov-empty">
            {p.state.repos.length ? (
              <T>没有符合筛选条件的仓库</T>
            ) : (
              <>
                <strong>
                  <T>还没有仓库</T>
                </strong>
                <span>
                  <T>扫描一个存放项目的文件夹，可以一次添加其中所有的 Git 仓库。</T>
                </span>
                <button className="primary" onClick={() => p.manage({ op: 'scan' })}>
                  <FolderSearch />
                  <T>扫描添加</T>
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {asking && (
        <Confirm
          {...asking}
          close={() => ask(undefined)}
          run={() => {
            p.runBatch(asking.op, asking.steps)
            ask(undefined)
          }}
        />
      )}
    </section>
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
  fetched,
  picked,
  toggle,
  open,
  retry,
  locate,
}: {
  repo: Repo
  current: boolean
  summary?: Summary
  error?: string
  missing: boolean
  result?: BatchResult
  running?: string
  fetched: number
  picked: boolean
  toggle: () => void
  open: () => void
  retry: (op: BatchOp) => void
  locate: () => void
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
        <TriangleAlert />
        <T>目录已移动或删除</T>
        <button className="link" onClick={locate}>
          <T>重新定位</T>
        </button>
      </span>
    )
  else if (result?.state === 'failed')
    status = (
      <span className="ov-state" data-tone="error" title={result.message}>
        <CircleAlert />
        <span className="ov-msg">
          <T vars={{ op: opName(result.op), message: result.message ?? '' }}>{'{op} 失败：{message}'}</T>
        </span>
        <button className="link" onClick={() => retry(result.op)}>
          <RotateCcw />
          <T>重试</T>
        </button>
      </span>
    )
  else if (error)
    status = (
      <span className="ov-state" data-tone="error" title={error}>
        <CircleAlert />
        <span className="ov-msg">{error}</span>
      </span>
    )
  else if (result?.state === 'ok')
    status = (
      <span className="ov-state" data-tone="ok">
        <Check />
        <T vars={{ op: opName(result.op) }}>{'{op} 完成'}</T>
      </span>
    )
  else if (result?.state === 'skipped')
    status = (
      <span className="ov-state" title={result.message}>
        <Minus />
        <span className="ov-msg">
          <T vars={{ op: opName(result.op), message: result.message ?? '' }}>{'跳过 {op}：{message}'}</T>
        </span>
      </span>
    )
  else if (s?.conflicts)
    status = (
      <span className="ov-state" data-tone="error">
        <CircleAlert />
        <T vars={{ count: s.conflicts }}>{'{count} 个冲突'}</T>
      </span>
    )
  else if (s && !s.changes && !s.ahead && !s.behind)
    status = (
      <span className="ov-state" data-tone="ok">
        <Check />
        <T>干净</T>
      </span>
    )
  return (
    <tr data-current={current || undefined} data-picked={picked || undefined} onDoubleClick={() => !missing && open()}>
      <td className="ov-check">
        <input type="checkbox" aria-label={t('选择 {name}', { name: repo.name })} checked={picked} onChange={toggle} />
      </td>
      <td className="ov-repo">
        <div>
          {repo.star && <Star className="star" fill="currentColor" aria-label={t('已收藏')} />}
          <strong>{repo.name}</strong>
          {current && (
            <span className="badge">
              <T>当前</T>
            </span>
          )}
          {repo.group && <span className="ov-tag">{repo.group}</span>}
        </div>
        <small title={repo.path}>{repo.path}</small>
      </td>
      <td>
        {s ? (
          <span
            className="chip"
            data-kind="local"
            title={s.upstream ? t('上游 {upstream}', { upstream: s.upstream }) : t('没有上游分支')}
          >
            <GitBranch />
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
          <span className="ov-faint">{missing || error ? '—' : <T>读取中…</T>}</span>
        )}
      </td>
      <td className="ov-num">{s ? s.changes || <span className="ov-faint">0</span> : ''}</td>
      <td className="ov-num">
        {s && (s.ahead || s.behind) ? (
          <span className="ov-sync">
            {!!s.ahead && (
              <span data-dir="ahead" title={t('领先上游 {count} 个提交', { count: s.ahead })}>
                ↑{s.ahead}
              </span>
            )}
            {!!s.behind && (
              <span data-dir="behind" title={t('落后上游 {count} 个提交', { count: s.behind })}>
                ↓{s.behind}
              </span>
            )}
          </span>
        ) : (
          s && (
            <span className="ov-faint">
              {s.upstream ? <T>同步</T> : <T>无上游</T>}
            </span>
          )
        )}
      </td>
      <td className="ov-time">
        {fetched ? <Ago date={new Date(fetched).toISOString()} /> : <span className="ov-faint"><T>从未</T></span>}
      </td>
      <td className="ov-status">{status}</td>
      <td className="ov-open">
        <button
          title={current ? t('回到工作台') : t('打开此仓库')}
          aria-label={t('打开 {name}', { name: repo.name })}
          disabled={missing}
          onClick={open}
        >
          <ArrowRight />
        </button>
      </td>
    </tr>
  )
}

/** Asks for a group name for some repositories; an empty name takes them out of their group. */
export function groupPrompt(prompt: (f: Form) => void, manage: (a: Action) => void, repos: Repo[], all: Repo[]) {
  if (!repos.length) return
  const groups = groupNames(all)
  const same = repos.every((r) => r.group === repos[0].group)
  prompt({
    title: repos.length === 1 ? '设置分组：{name}' : '设置分组（{count} 个仓库）',
    vars: repos.length === 1 ? { name: repos[0].name } : { count: repos.length },
    fields: [
      {
        label: '分组名称',
        optional: true,
        hint: groups.length ? '已有分组：{groups}。留空表示移出分组。' : '留空表示移出分组。',
        validate: (v) => (v.length > 40 ? '最多 40 个字符' : [...v].some((ch) => ch.charCodeAt(0) < 32) ? '不能包含控制字符' : ''),
      },
    ],
    initial: [same ? (repos[0].group ?? '') : ''],
    confirm: '保存',
    submit: ([group]) => manage({ op: 'group', ids: repos.map((r) => r.id) as [string, ...string[]], group }),
  })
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
}: {
  scan: ScanResult
  groups: Repo[]
  close: () => void
  add: (paths: [string, ...string[]], group: string) => void
}) {
  const fresh = scan.found.filter((f) => !f.known)
  const [picked, pick] = useState(() => new Set(fresh.map((f) => f.path)))
  const [group, setGroup] = useState('')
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
                    <span title={f.path}>{f.known ? <T>已在列表中</T> : f.path}</span>
                  </label>
                </li>
              ))}
            </ul>
            <label className="ov-field">
              <span>
                <T>放入分组</T> <small>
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

/** Lists what a batch Pull will do in each repository, and what it leaves out and why. */
function Confirm({ op, steps, close, run }: { op: BatchOp; steps: Step[]; close: () => void; run: () => void }) {
  const go = steps.filter((s) => s.command)
  const skip = steps.filter((s) => !s.command)
  const label = op === 'push' ? 'Push' : 'Pull'
  return (
    <Dialog title="批量 {op}" vars={{ op: label }} close={close}>
      <div className="pad ov-confirm">
        <p>
          {op === 'push' ? (
            <T vars={{ count: go.length }}>{'将把下列 {count} 个仓库的当前分支推送到各自的上游。'}</T>
          ) : (
            <T vars={{ count: go.length }}>{'将在下列 {count} 个仓库快进拉取上游提交，不会产生合并提交。'}</T>
          )}
        </p>
        <ul className="ov-plan">
          {go.map((s) => (
            <li key={s.repo.id}>
              <strong>{s.repo.name}</strong>
              <span>{s.detail}</span>
            </li>
          ))}
        </ul>
        {!!skip.length && (
          <details>
            <summary>
              <T vars={{ count: skip.length }}>{'跳过 {count} 个仓库'}</T>
            </summary>
            <ul className="ov-plan">
              {skip.map((s) => (
                <li key={s.repo.id}>
                  <strong>{s.repo.name}</strong>
                  <span>{s.skip}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <footer>
          <button type="button" className="secondary" onClick={close}>
            <T>取消</T>
          </button>
          <button type="button" className="primary" onClick={run}>
            <T vars={{ op: label, count: go.length }}>{'{op} {count} 个仓库'}</T>
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
