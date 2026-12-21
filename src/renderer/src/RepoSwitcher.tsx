import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { CircleAlert, Ellipsis, FolderGit2, GitBranch, Search, Star, TriangleAlert, Check } from 'lucide-react'
import type { Repo, Status, Summary } from '../../shared/ipc'
import { MiddleText } from './components'
import { exitMs } from './motion'
import { T, useTx, useTxPrimary } from './i18n'
import {
  arrange,
  duplicateNames,
  isError,
  parentFolder,
  summarize,
  type RepoInfo,
  type RepoInfoState,
} from './repoList'

/** An action row below the repository list. */
export type SwitcherAction = {
  label: string
  icon: ComponentType
  /** Shortcut label such as "Ctrl+O". */
  keys?: string
  run: () => void
}
export type SwitcherAnchor = { left: number; bottom: number; width: number }
type Props = {
  anchor: SwitcherAnchor
  repos: Repo[]
  /** The open repository and its live status, which needs no extra request. */
  current?: { id: string; status?: Status }
  actions: SwitcherAction[]
  load: (id: string) => Promise<Summary>
  /** Ids of repositories whose folder is gone; they are not read. */
  missing?: string[]
  close: () => void
  onSwitch: (repo: Repo) => void
  onStar: (repo: Repo) => void
  onLocate: (repo: Repo) => void
  onForget: (repo: Repo) => void
  /** Opens the secondary action menu of a repository at a point. */
  onMore: (repo: Repo, x: number, y: number) => void
}

/** Last known summaries, shown at once on reopening while fresh ones load. Never trusted as current. */
const memory = new Map<string, RepoInfo | { error: string }>()
const PARALLEL = 3
const SEARCH_FROM = 6

function Meta({ info, current }: { info: RepoInfoState; current: boolean }) {
  const t = useTx()
  if (!info)
    return (
      <span className="sw-meta" aria-busy="true">
        <i className="sw-skel" />
      </span>
    )
  if (isError(info))
    return (
      <span className="sw-meta sw-bad" title={t(info.error)}>
        <TriangleAlert aria-hidden="true" />
        <span>{current ? <T>无法读取状态</T> : <T>未找到或无法读取</T>}</span>
      </span>
    )
  const branch = info.detached ? t('分离 HEAD') : info.branch || t('未提交')
  return (
    <span className="sw-meta">
      <span className="chip" data-kind="local" title={info.detached ? t('分离 HEAD') : info.branch || t('尚无提交')}>
        <GitBranch aria-hidden="true" />
        <MiddleText text={branch} />
      </span>
      {info.ahead > 0 && (
        <span className="sw-sync" title={t('领先上游 {count} 个提交，可推送', { count: info.ahead })}>
          ↑{info.ahead}
        </span>
      )}
      {info.behind > 0 && (
        <span className="sw-sync" title={t('落后上游 {count} 个提交，可拉取', { count: info.behind })}>
          ↓{info.behind}
        </span>
      )}
      {info.conflicts > 0 && (
        <span className="sw-conflict" title={t('{count} 个文件存在冲突', { count: info.conflicts })}>
          <CircleAlert aria-hidden="true" />
          <T vars={{ count: info.conflicts }}>{'{count} 个冲突'}</T>
        </span>
      )}
    </span>
  )
}

export default function RepoSwitcher(p: Props) {
  const t = useTx()
  const tp = useTxPrimary()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [infos, setInfos] = useState<Record<string, RepoInfoState>>({})
  const props = useRef(p)
  props.current = p
  const leaving = useRef(false)
  const sections = useMemo(() => arrange(p.repos, query, p.current?.id), [p.repos, query, p.current?.id])
  const dup = useMemo(() => duplicateNames(p.repos), [p.repos])
  const order = sections.flatMap((s) => s.repos)
  const orderKey = order.map((r) => r.id).join('|')
  const searchable = p.repos.length >= SEARCH_FROM

  // Close on outside pointer or focus, return focus to where it was, and handle Escape.
  useEffect(() => {
    const el = root.current!
    const prev = document.activeElement
    const off = (e: Event) => {
      const target = e.target as Element | null
      // The trigger toggles the switcher itself; do not close here or its click would reopen it.
      if (!el.contains(target) && !target?.closest?.('[data-switcher-trigger]')) dismiss()
    }
    document.addEventListener('pointerdown', off)
    document.addEventListener('focusin', off)
    return () => {
      document.removeEventListener('pointerdown', off)
      document.removeEventListener('focusin', off)
      if (prev instanceof HTMLElement && document.activeElement === document.body) prev.focus()
    }
  }, [])
  useEffect(() => {
    // With a search box it takes focus; otherwise the current row does.
    const first = searchable ? input.current : list.current?.querySelector<HTMLElement>('[data-nav]')
    first?.focus({ preventScroll: true })
  }, [])

  // Status loading: only rows that scroll into view are read, a few at a time.
  const asked = useRef(new Set<string>())
  const queue = useRef<string[]>([])
  const running = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const known = (id: string) => memory.get(id)
  useEffect(() => {
    const pump = () => {
      while (alive.current && running.current < PARALLEL && queue.current.length) {
        const id = queue.current.shift()!
        running.current++
        props.current
          .load(id)
          .then((s): RepoInfoState => summarize(s))
          .catch((e): RepoInfoState => ({ error: e instanceof Error ? e.message : String(e) }))
          .then((info) => {
            if (!info) return
            memory.set(id, info)
            if (alive.current) setInfos((prev) => ({ ...prev, [id]: info }))
          })
          .finally(() => {
            running.current--
            pump()
          })
      }
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.id
          if (!e.isIntersecting || !id || asked.current.has(id) || id === props.current.current?.id) continue
          asked.current.add(id)
          if (props.current.missing?.includes(id)) continue
          queue.current.push(id)
        }
        pump()
      },
      { root: list.current },
    )
    list.current?.querySelectorAll('[data-id]').forEach((row) => io.observe(row))
    return () => io.disconnect()
  }, [orderKey])
  // Forget summaries of repositories that were removed or relocated while open.
  useEffect(() => {
    const ids = new Set(p.repos.map((r) => r.id))
    for (const id of [...memory.keys()]) if (!ids.has(id)) memory.delete(id)
  }, [p.repos])

  const infoOf = (r: Repo): RepoInfoState =>
    r.id === p.current?.id
      ? p.current.status
        ? summarize(p.current.status)
        : undefined
      : p.missing?.includes(r.id)
        ? { error: '目录已移动或删除' }
        : (infos[r.id] ?? known(r.id))

  // Plays the switcher's exit, then hands over to the owner's close. The first call wins, so the
  // outside-click, Escape and choose paths cannot close it twice.
  function dismiss() {
    if (leaving.current) return
    leaving.current = true
    const ms = exitMs()
    if (!ms) return props.current.close()
    root.current!.dataset.leaving = ''
    setTimeout(() => props.current.close(), ms)
  }
  function nav() {
    return Array.from(root.current!.querySelectorAll<HTMLElement>('[data-nav]'))
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      dismiss()
      return
    }
    const items = nav()
    const at = items.indexOf(target)
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key]
    if (move !== undefined && !(target === input.current && (e.key === 'Home' || e.key === 'End'))) {
      e.preventDefault()
      if (!items.length) return
      // From the search box, ArrowUp stays put and ArrowDown enters the list.
      if (target === input.current) {
        if (e.key === 'ArrowDown') items[0].focus()
        return
      }
      if (move < 0 && searchable) input.current?.focus()
      else items[(move + items.length) % items.length].focus()
      return
    }
    if (target === input.current) {
      if (e.key === 'Enter') {
        e.preventDefault()
        const first = order[0]
        if (first) choose(first)
      }
      return
    }
    // Row-level keys: left/right walk the buttons of one row, digits switch, letters start a search.
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const row = target.closest('.sw-row')
      const buttons = row ? Array.from(row.querySelectorAll<HTMLElement>('button')) : []
      const i = buttons.indexOf(target)
      if (i >= 0) {
        e.preventDefault()
        buttons[Math.max(0, Math.min(buttons.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))].focus()
      }
    } else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const repo = order[Number(e.key) - 1]
      if (repo) {
        e.preventDefault()
        choose(repo)
      }
    } else if (searchable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      input.current?.focus()
    }
  }
  function choose(r: Repo) {
    dismiss()
    if (r.id !== p.current?.id) p.onSwitch(r)
  }
  function more(r: Repo, e: MouseEvent<HTMLElement>) {
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'contextmenu' && e.clientX) p.onMore(r, e.clientX, e.clientY)
    else {
      const b = e.currentTarget.getBoundingClientRect()
      p.onMore(r, b.left, b.bottom + 4)
    }
  }

  const width = Math.min(innerWidth - 16, 420)
  const left = Math.max(8, Math.min(p.anchor.left, innerWidth - Math.max(300, width) - 8))
  const top = p.anchor.bottom + 4
  let index = 0
  return (
    <div
      ref={root}
      className="switcher"
      role="dialog"
      aria-label={t('切换仓库')}
      style={{ left, top, maxHeight: Math.max(240, innerHeight - top - 12), minWidth: Math.min(300, innerWidth - 16) }}
      onKeyDown={onKeyDown}
    >
      {searchable && (
        <label className="sw-search">
          <Search aria-hidden="true" />
          <input
            ref={input}
            value={query}
            placeholder={tp('搜索仓库名称或路径')}
            aria-label={t('搜索仓库')}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      <div className="sw-list" ref={list} role="menu" aria-label={t('仓库')}>
        {!p.repos.length && (
          <div className="sw-empty">
            <T>还没有仓库。打开、初始化或克隆一个，即可开始使用。</T>
          </div>
        )}
        {!!p.repos.length && !sections.length && (
          <div className="sw-empty">
            <T>未匹配到仓库</T>
          </div>
        )}
        {sections.map((s) => (
          <div key={s.key} role="group" aria-label={t(s.title)}>
            <div className="sw-title" aria-hidden="true">
              <T>{s.title}</T>
              <span className="badge">{s.repos.length}</span>
            </div>
            {s.repos.map((r) => {
              const info = infoOf(r)
              const isCurrent = r.id === p.current?.id
              const broken = isError(info)
              const n = ++index
              return (
                <div
                  key={r.id}
                  className="sw-row"
                  style={{ '--i': Math.min(n - 1, 8) } as CSSProperties}
                  data-id={r.id}
                  data-broken={broken || undefined}
                  onContextMenu={(e) => more(r, e)}
                >
                  <button
                    data-nav
                    role="menuitemradio"
                    aria-checked={isCurrent}
                    className="sw-main"
                    title={n <= 9 ? `${r.path}\n${t('按 {n} 切换', { n })}` : r.path}
                    onClick={() => choose(r)}
                  >
                    <span className="sw-mark" aria-hidden="true">
                      {isCurrent ? <Check /> : <FolderGit2 />}
                    </span>
                    <span className="sw-text">
                      <span className="sw-name">
                        <MiddleText text={r.name} />
                        {dup.has(r.name) && <small>{parentFolder(r.path)}</small>}
                      </span>
                      <Meta info={info} current={isCurrent} />
                    </span>
                    {!!info && !isError(info) && info.changes > 0 && (
                      <span className="badge accent" title={t('{count} 个未提交改动', { count: info.changes })}>
                        {info.changes}
                      </span>
                    )}
                  </button>
                  {broken && !isCurrent && (
                    <span className="sw-fix">
                      <button
                        onClick={() => {
                          memory.delete(r.id)
                          dismiss()
                          p.onLocate(r)
                        }}
                      >
                        <T>重新定位</T>
                      </button>
                      <button
                        className="danger"
                        title={t('仅从列表移除，不删除文件')}
                        onClick={() => {
                          memory.delete(r.id)
                          p.onForget(r)
                        }}
                      >
                        <T>移除</T>
                      </button>
                    </span>
                  )}
                  <button
                    className="sw-star"
                    role="menuitemcheckbox"
                    aria-checked={r.star}
                    title={r.star ? t('取消收藏') : t('收藏（置顶）')}
                    aria-label={t(r.star ? '取消收藏 {name}' : '收藏 {name}', { name: r.name })}
                    data-on={r.star || undefined}
                    onClick={() => p.onStar(r)}
                  >
                    <Star />
                  </button>
                  <button
                    className="sw-more"
                    role="menuitem"
                    aria-haspopup="menu"
                    title={t('更多操作')}
                    aria-label={t('{name} 更多操作', { name: r.name })}
                    onClick={(e) => more(r, e)}
                  >
                    <Ellipsis />
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <hr />
      <div className="sw-actions" role="group" aria-label={t('添加仓库')}>
        {p.actions.map(({ label, icon: Icon, keys, run }) => (
          <button
            key={label}
            data-nav
            role="menuitem"
            onClick={() => {
              dismiss()
              run()
            }}
          >
            <Icon />
            <span>
              <T>{label}</T>
            </span>
            {keys && <kbd>{keys}</kbd>}
          </button>
        ))}
      </div>
      {!!p.repos.length && (
        <div className="sw-hint" aria-hidden="true">
          {t('↑↓ 选择 · Enter 打开 · 1–9 快速切换 · Esc 关闭')}
        </div>
      )}
    </div>
  )
}
