import { type ComponentType, type KeyboardEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from 'react'
import { IconAlert, IconBranch, IconCheck, IconMore, IconRepo, IconSearch, IconStar, IconWarn } from '@/icons'
import type { Repo, Status, Summary } from '@shared/ipc'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { usePresence } from '@/motion/presence'
import { ClearButton } from '@/ui/EmptyState'
import { MiddleText } from '@/ui/MiddleText'
import { FloatGlass } from '@/ui/Glass'
import { GrowHead, growthOf, placeSurface } from '@/ui/Grow'
import { tip } from '@/ui/Tooltip'
import { arrange, duplicateNames, isError, parentFolder, type RepoInfo, type RepoInfoState, summarize } from '@/git/repoList'

/** An action row below the repository list. */
export type SwitcherAction = {
  label: string
  icon: ComponentType
  /** Shortcut label such as "Ctrl+O". */
  keys?: string
  run: () => void
}
/** What was pressed to open the switcher, which it then grows out of. */
export type SwitcherAnchor = { control: Element }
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
  /** Opens the secondary action menu of a repository: at a point, or out of the button that was pressed for it. */
  onMore: (repo: Repo, at: Element | { x: number; y: number }) => void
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
      <span className="sw-meta sw-bad" {...tip(t(info.error))}>
        <IconWarn aria-hidden="true" />
        <span>{current ? <T>无法读取状态</T> : <T>未找到或无法读取</T>}</span>
      </span>
    )
  const branch = info.detached ? t('分离 HEAD') : info.branch || t('未提交')
  return (
    <span className="sw-meta">
      <span className="chip" data-kind="local" {...tip(info.detached ? t('分离 HEAD') : info.branch || t('尚无提交'))}>
        <IconBranch aria-hidden="true" />
        <MiddleText text={branch} />
      </span>
      {info.ahead > 0 && (
        <span className="sw-sync" {...tip(t('领先上游 {count} 个提交，可推送', { count: info.ahead }))}>
          ↑{info.ahead}
        </span>
      )}
      {info.behind > 0 && (
        <span className="sw-sync" {...tip(t('落后上游 {count} 个提交，可拉取', { count: info.behind }))}>
          ↓{info.behind}
        </span>
      )}
      {info.conflicts > 0 && (
        <span className="sw-conflict" {...tip(t('{count} 个文件存在冲突', { count: info.conflicts }))}>
          <IconAlert aria-hidden="true" />
          <T vars={{ count: info.conflicts }}>{'{count} 个冲突'}</T>
        </span>
      )}
    </span>
  )
}

export function RepoSwitcher(p: Props) {
  const t = useTx()
  const tp = useTxPrimary()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [infos, setInfos] = useState<Record<string, RepoInfoState>>({})
  const props = useRef(p)
  props.current = p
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

  const [growth] = useState(() => growthOf(p.anchor.control, t('切换仓库')))
  const leave = usePresence(root, 'translateY(-6px) scale(0.985)', undefined, true, (el) => {
    const source = placeSurface(el, growth)
    // Held, or summaries read later would widen it under the pointer.
    el.style.width = el.offsetWidth + 'px'
    return source
  })
  useFlip(list, { exits: false })
  function dismiss() {
    leave(() => props.current.close())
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
    p.onMore(r, e.type === 'contextmenu' && e.clientX ? { x: e.clientX, y: e.clientY } : e.currentTarget)
  }

  let index = 0
  return (
    <div
      ref={root}
      className="switcher float"
      role="dialog"
      aria-label={t('切换仓库')}
      style={{ minWidth: Math.min(300, innerWidth - 16) }}
      onKeyDown={onKeyDown}
    >
      <FloatGlass />
      <GrowHead growth={growth} onPress={dismiss} />
      <div className="sw-body" data-grow-body>
        {searchable && (
          <label className="field-box sw-search">
            <IconSearch aria-hidden="true" />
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
              {query && <ClearButton field={input} clear={() => setQuery('')} />}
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
                    data-id={r.id}
                    data-broken={broken || undefined}
                    onContextMenu={(e) => more(r, e)}
                  >
                    <button
                      data-nav
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      className="sw-main"
                      {...tip(n <= 9 ? `${r.path}\n${t('按 {n} 切换', { n })}` : r.path)}
                      onClick={() => choose(r)}
                    >
                      <span className="sw-mark" data-icon-slot aria-hidden="true">
                        {isCurrent ? <IconCheck /> : <IconRepo />}
                      </span>
                      <span className="sw-text">
                        <span className="sw-name">
                          <MiddleText text={r.name} of={r.id} />
                          {dup.has(r.name) && <small>{parentFolder(r.path)}</small>}
                        </span>
                        <Meta info={info} current={isCurrent} />
                      </span>
                      {!!info && !isError(info) && info.changes > 0 && (
                        <span className="badge accent" {...tip(t('{count} 个未提交改动', { count: info.changes }))}>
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
                          {...tip(t('仅从列表移除，不删除文件'))}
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
                      {...tip(r.star ? t('取消收藏') : t('收藏（置顶）'))}
                      aria-label={t(r.star ? '取消收藏 {name}' : '收藏 {name}', { name: r.name })}
                      data-on={r.star || undefined}
                      onClick={() => p.onStar(r)}
                    >
                      <IconStar />
                    </button>
                    <button
                      className="sw-more"
                      role="menuitem"
                      aria-haspopup="menu"
                      {...tip(t('更多操作'))}
                      aria-label={t('{name} 更多操作', { name: r.name })}
                      onClick={(e) => more(r, e)}
                    >
                      <IconMore />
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
            {tp('↑↓ 选择 · Enter 打开 · 1–9 快速切换 · Esc 关闭')}
          </div>
        )}
      </div>
    </div>
  )
}
