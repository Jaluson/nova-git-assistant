import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { History as HistoryIcon, SearchX } from 'lucide-react'
import type { Commit } from '../../shared/ipc'
import { refsKey, useRead } from './WorkspaceDiff'
import { lbl, plainLabel, type Label } from './components'
import { writeStored } from './persist'
import { ipcError } from './useTagRemotes'
import { reachable } from './commitReach'
import { T, useTx } from './i18n'
import { HistoryList } from './history/HistoryList'
import { blank, looksLikeHash, periods, savedFilters, HistoryToolbar, type Filters } from './history/HistoryToolbar'
import { CommitDetail } from './history/CommitDetail'
import type { Action, Shared } from './history/types'
export { short, type Action, type Context, type Copy } from './history/types'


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
  const { id, status } = shared
  const [saved] = useState(() => savedFilters(id))
  const [input, setInput] = useState(saved)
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
  /** The search box's Enter: a tag name or loaded hash opens that commit, anything else searches. */
  const submit = () => {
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
      <HistoryToolbar
        input={input}
        setInput={setInput}
        filters={filters}
        active={active}
        apply={apply}
        setScope={setScope}
        submit={submit}
      />
      {jumpError && (
        <div className="ws-note ws-error selectable" role="alert">
          <span>{jumpError}</span>
        </div>
      )}
      <div className="ws-scroll" key={JSON.stringify(filters)}>
        <HistoryList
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
