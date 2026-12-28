// The history's search box, filter panel, display and jump menu, and the active filter chips.
import { type ReactNode, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Glyph, IconClose, IconEye, IconLetterCase, IconRegex, IconSearch, IconSliders, IconStar } from '@/icons'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { sparkle } from '@/motion/celebrate'
import { useOnHide } from '@/motion/Stage'
import { layoutBox } from '@/motion/morph'
import { GrowHead, type Growth, growthOf, placeSurface } from '@/ui/Grow'
import { Select } from '@/ui/Select'
import { Lbl, plainLabel } from '@/ui/label'
import { tip } from '@/ui/Tooltip'
import { FloatGlass } from '@/ui/Glass'
import { refit, useLinger } from '@/motion/presence'
import {
  type ActiveFilter,
  blank,
  clearOne,
  type Filters,
  looksLikeHash,
  periods,
  regexProblem,
  SCOPES,
  type SearchScope,
} from '@/git/filters'
import { Ui } from '@/git/services'
import { DENSITIES, type Density, type DisplayPrefs, pruneDisplay } from './displayPrefs'

/** Where the history should jump to (`value`: a branch name, or a date as YYYY-MM-DD). */
export type Jump = { kind: 'head' | 'upstream' | 'branch' | 'date'; value?: string }
type Menu = 'scope' | 'filters' | 'display'

const scopeNames: Record<SearchScope, string> = { message: '提交信息', author: '作者', code: '代码内容' }
const searchLabels: Record<SearchScope, string> = { message: '搜索提交信息', author: '搜索作者', code: '搜索代码内容' }
const densityNames: Record<Density, string> = { compact: '紧凑', standard: '标准', comfortable: '宽松' }
const places = [
  ['bottom', '列表下方'],
  ['right', '列表右侧'],
] as const
/** Most branches listed at once in a branch picker; typing narrows it. */
const LISTED = 40

export function HistoryToolbar({
  input,
  setInput,
  filters,
  active,
  apply,
  setScope,
  submit,
  display,
  setDisplay,
  branches,
  upstream,
  extra,
  onJump,
}: {
  /** What the search box and filter panel show (applied on Enter or 应用). */
  input: Filters
  setInput: (next: Filters) => void
  /** The filters in force. */
  filters: Filters
  active: ActiveFilter[]
  apply: (next: Filters) => void
  setScope?: (names?: string[]) => void
  /** Enter in the search box (the current input). */
  submit: () => void
  display: DisplayPrefs
  setDisplay: (patch: Partial<DisplayPrefs>) => void
  /** The repository's branches (`status.branches`), for the hidden / favorite lists and the jump list. */
  branches?: { name: string; remote?: boolean }[]
  /** The current branch's upstream (`status.upstream`); '' disables the jump to it. */
  upstream?: string
  /** Right-hand slot (the operation log button). */
  extra?: ReactNode
  onJump: (to: Jump) => void
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const [menu, setMenu] = useState<Menu | null>(null)
  const names = useMemo(() => branches?.map((b) => b.name) ?? [], [branches])
  const problem = input.regex && input.scope !== 'author' ? regexProblem(input.query) : ''
  // A name that no longer exists is dropped from the saved lists, but never while the branch list is still empty.
  useEffect(() => {
    if (!names.length) return
    const next = pruneDisplay(display, names)
    if (next !== display) setDisplay({ hidden: next.hidden, favorite: next.favorite })
  }, [display, setDisplay, names])
  const placeholder = input.regex
    ? tp('输入正则表达式，回车确认')
    : input.scope === 'author'
      ? tp('搜索作者')
      : input.scope === 'code'
        ? tp('搜索增删的代码，回车确认')
        : tp('搜索提交、哈希或标签')
  /** A search option changed: re-run an applied search right away, otherwise just remember it for Enter. */
  const change = (patch: Partial<Filters>) => {
    const next = { ...input, ...patch }
    if (filters.query && next.query.trim() && !(next.regex && regexProblem(next.query))) {
      setMenu(null)
      apply(next)
    } else setInput(next)
  }
  return (
    <div className="hx-tb">
      <div className="hx-tb-row">
        <form
          className="ws-search hx-tb-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            setMenu(null)
            // An obviously broken expression is explained under the box instead of sent to Git.
            if (problem && input.query.trim() && !looksLikeHash(input.query)) return
            submit()
          }}
        >
          <span className="field-box hx-tb-box">
            <IconSearch aria-hidden="true" />
            <input
              type="search"
              data-testid="history-search"
              aria-label={t(searchLabels[input.scope])}
              aria-invalid={!!problem || undefined}
              aria-describedby={problem ? 'hx-search-problem' : undefined}
              placeholder={placeholder}
              value={input.query}
              maxLength={256}
              onChange={(e) => {
                setInput({ ...input, query: e.target.value })
                if (!e.target.value && filters.query) close(apply, { ...input, query: '' })
              }}
            />
            <Popover
              open={menu === 'scope'}
              setOpen={(o) => setMenu(o ? 'scope' : null)}
              title={t('搜索选项：范围、正则表达式、区分大小写')}
              label={t('搜索选项')}
              testid="history-search-scope"
              // What is not as usual can be read off the button.
              text={[t(scopeNames[input.scope]), input.regex && '.*', input.caseSensitive && 'Aa'].filter(Boolean).join(' · ')}
              pressed={input.scope !== 'message' || input.regex || input.caseSensitive}
              role="menu"
              panelClass="hx-menu hx-menu-scope"
            >
              {SCOPES.map((scope) => (
                <button
                  key={scope}
                  type="button"
                  role="menuitemradio"
                  aria-checked={input.scope === scope}
                  data-testid={'history-search-scope-' + scope}
                  onClick={() => {
                    setMenu(null)
                    change({ scope })
                  }}
                >
                  <T>{scopeNames[scope]}</T>
                </button>
              ))}
              <hr />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={input.regex}
                data-testid="history-search-regex"
                onClick={() => change({ regex: !input.regex })}
              >
                <IconRegex aria-hidden="true" />
                <T>正则表达式</T>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={input.caseSensitive}
                data-testid="history-search-case"
                onClick={() => change({ caseSensitive: !input.caseSensitive })}
              >
                <IconLetterCase aria-hidden="true" />
                <T>区分大小写</T>
              </button>
            </Popover>
          </span>
          <Popover
            open={menu === 'filters'}
            setOpen={(o) => setMenu(o ? 'filters' : null)}
            icon={<IconSliders />}
            title={t('筛选：当前分支、作者、路径、时间')}
            label={t('筛选')}
            pressed={!!active.length}
            badge={active.length || undefined}
            parent
            panelClass="ws-filters"
          >
            <label className="hx-check">
              <input type="checkbox" checked={filters.current} onChange={(e) => close(apply, { ...input, current: e.target.checked })} />
              <span>
                <T>仅当前分支</T>
              </span>
            </label>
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
              <Select label={t('时间范围')} value={input.days} options={periods} onChange={(days) => close(apply, { ...input, days })} />
              <button className="primary">
                <T>应用</T>
              </button>
            </div>
          </Popover>
        </form>
        <div className="hx-tb-actions">
          <Popover
            open={menu === 'display'}
            setOpen={(o) => setMenu(o ? 'display' : null)}
            icon={<IconEye />}
            title={t('跳转到 HEAD、上游、分支或日期；设置历史的显示方式')}
            label={t('显示与跳转')}
            testid="history-display"
            text={t('显示与跳转')}
            pressed={display.dimOthers || display.firstParent || display.collapse || !!display.hidden.length}
          >
            <DisplayMenu
              display={display}
              setDisplay={setDisplay}
              branches={names}
              upstream={upstream}
              go={(to) => {
                setMenu(null)
                onJump(to)
              }}
              close={() => setMenu(null)}
            />
          </Popover>
          {extra}
        </div>
      </div>
      {problem && (
        <div className="hx-tb-problem" id="hx-search-problem" role="status">
          <T>{problem}</T>
        </div>
      )}
      {!!active.length && (
        <div className="ws-active-filters" role="group" aria-label={t('当前筛选')}>
          {active.map(({ name, chip }) => (
            <span key={name} className="chip" {...tip(plainLabel(chip, t))}>
              <span>
                <Lbl label={chip} />
              </span>
              <button
                aria-label={t('清除{name}筛选', { name: t(name) })}
                {...tip(t('清除{name}筛选', { name: t(name) }))}
                onClick={() => {
                  if (name === '分支') return setScope?.(undefined)
                  close(apply, { ...filters, ...clearOne(name) })
                }}
              >
                <IconClose />
              </button>
            </span>
          ))}
          <button
            className="ws-clear"
            onClick={() => {
              setScope?.(undefined)
              close(apply, blank)
            }}
          >
            <T>全部清除</T>
          </button>
        </div>
      )}
    </div>
  )
  /** Closes the open menu, then runs `fn`. */
  function close(fn: (next: Filters) => void, next: Filters) {
    setMenu(null)
    fn(next)
  }
}

/**
 * A button that opens a floating panel. The parent decides which one is open (`open`), so only one is at a time.
 * Esc closes it and returns focus to the button; a press outside closes it; focus moves into the panel on open.
 */
function Popover({
  open,
  setOpen,
  icon,
  title,
  label,
  testid,
  text,
  pressed,
  badge,
  parent,
  panelClass,
  role = 'dialog',
  children,
}: {
  open: boolean
  setOpen: (open: boolean) => void
  icon?: ReactNode
  title: string
  label: string
  testid?: string
  /** Shown beside the icon (else the button is icon-only). */
  text?: string
  pressed?: boolean
  badge?: number
  /** The panel spans the enclosing search bar, leftwards from the button. */
  parent?: boolean
  panelClass?: string
  role?: 'dialog' | 'menu'
  children: ReactNode
}) {
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const [growth, setGrowth] = useState<Growth>()
  // The panel is the button grown (ui/Grow).
  const place = (el: HTMLDivElement | HTMLElement) => {
    if (!growth) return
    const bar = parent && root.current?.closest('.hx-tb')?.getBoundingClientRect()
    // As wide as the search bar, short of its margin, and ending a little beyond the button it came out of.
    if (bar) el.style.width = Math.max(240, layoutBox(growth.control).right + 6 - bar.left - 8) + 'px'
    return placeSurface(el, growth, { leftward: parent })
  }
  const drawn = useLinger(panel, open, 'translateY(-6px) scale(0.985)', undefined, place)
  // What it held, for as long as it takes to leave.
  const last = useRef(children)
  if (open) last.current = children
  const close = useRef(setOpen)
  close.current = setOpen
  useOnHide(() => setOpen(false))
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close.current(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // A dropdown inside the panel (the time range) closes itself first.
      if ((e.target as Element | null)?.closest?.('[popover]:popover-open')) return
      e.stopPropagation()
      e.preventDefault()
      close.current(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el) return
    const focusable = el.querySelector<HTMLElement>('[aria-checked="true"], [data-autofocus], input, button')
    focusable?.focus({ preventScroll: true })
    const again = () => refit(el, () => place(el))
    addEventListener('resize', again)
    return () => removeEventListener('resize', again)
  }, [open, parent])
  const arrows = (e: React.KeyboardEvent) => {
    if (role !== 'menu' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    e.preventDefault()
    items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
  }
  return (
    <span className="hx-popover" ref={root} data-anchor={parent ? 'parent' : undefined}>
      <button
        ref={trigger}
        type="button"
        className="ws-tool hx-tool"
        data-testid={testid}
        data-text={text ? '' : undefined}
        aria-pressed={pressed || open}
        aria-expanded={open}
        aria-haspopup={role}
        aria-controls={open ? id : undefined}
        aria-label={label}
        {...tip(title)}
        onClick={() => {
          if (!open) setGrowth(growthOf(trigger.current!, label))
          setOpen(!open)
        }}
      >
        {icon}
        {text && <span className="hx-tool-text">{text}</span>}
        {!!badge && <span className="badge accent">{badge}</span>}
      </button>
      {drawn && (
        <div
          ref={panel}
          id={id}
          role={role}
          aria-label={label}
          className={'hx-pop-panel float ' + (panelClass ?? '')}
          inert={!open}
          onKeyDown={arrows}
        >
          <FloatGlass />
          {growth && <GrowHead growth={growth} onPress={() => setOpen(false)} />}
          <div className="hx-pop-grow" data-grow-body>
            <div className="hx-pop-body">{open ? children : last.current}</div>
          </div>
        </div>
      )}
    </span>
  )
}

/** A search box over a list of branch names; `row` draws each match. */
function BranchPicker({
  names,
  row,
  empty,
  first,
}: {
  names: string[]
  row: (name: string) => ReactNode
  empty: string
  /** Names listed before the others (the favorites). */
  first?: string[]
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const [needle, setNeedle] = useState('')
  const found = useMemo(() => {
    const q = needle.trim().toLowerCase()
    const pinned = new Set(first)
    const matches = names.filter((n) => !q || n.toLowerCase().includes(q))
    return [...matches.filter((n) => pinned.has(n)), ...matches.filter((n) => !pinned.has(n))]
  }, [names, needle, first])
  return (
    <div className="hx-picker">
      <input
        type="search"
        data-autofocus
        value={needle}
        maxLength={256}
        aria-label={t('搜索分支')}
        placeholder={tp('搜索分支')}
        onChange={(e) => setNeedle(e.target.value)}
      />
      <ul>
        {found.slice(0, LISTED).map((name) => (
          <li key={name}>{row(name)}</li>
        ))}
      </ul>
      {!found.length && <p className="hx-pop-note">{needle ? t('没有匹配的分支') : empty}</p>}
      {found.length > LISTED && (
        <p className="hx-pop-note">
          <T vars={{ count: found.length - LISTED }}>{'还有 {count} 个，继续输入以缩小范围'}</T>
        </p>
      )}
    </div>
  )
}

function JumpMenu({ upstream, go }: { upstream?: string; go: (to: Jump) => void }) {
  const t = useTx()
  const [date, setDate] = useState('')
  const today = new Date().toLocaleDateString('sv')
  return (
    <div className="hx-jump">
      <button type="button" className="hx-item" data-testid="history-jump-head" onClick={() => go({ kind: 'head' })}>
        <T>回到 HEAD</T>
      </button>
      <button
        type="button"
        className="hx-item"
        data-testid="history-jump-upstream"
        disabled={upstream === ''}
        {...tip(upstream === '' ? t('当前分支没有上游') : upstream)}
        onClick={() => go({ kind: 'upstream' })}
      >
        <T>跳到上游</T>
        {upstream && <code>{upstream}</code>}
      </button>
      <form
        className="hx-date"
        onSubmit={(e) => {
          e.preventDefault()
          if (date) go({ kind: 'date', value: date })
        }}
      >
        <label>
          <span>
            <T>按日期</T>
          </span>
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button className="secondary" disabled={!date}>
          <T>跳转</T>
        </button>
      </form>
    </div>
  )
}

/** Where to go in the history and how it is drawn. The one list of branches serves both: a name jumps, its buttons pin or hide it. */
function DisplayMenu({
  display,
  setDisplay,
  branches,
  upstream,
  go,
  close,
}: {
  display: DisplayPrefs
  setDisplay: (patch: Partial<DisplayPrefs>) => void
  branches: string[]
  upstream?: string
  go: (to: Jump) => void
  close: () => void
}) {
  const t = useTx()
  const toggles = [
    ['dimOthers', '淡化非当前分支的提交'],
    ['firstParent', '只看第一父提交'],
    ['collapse', '折叠线性段'],
  ] as const
  const ui = useContext(Ui)!
  const flip = (list: string[], name: string) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name])
  return (
    <div className="hx-display">
      <JumpMenu upstream={upstream} go={go} />
      <div className="hx-pop-title">
        <T>显示</T>
      </div>
      {toggles.map(([key, text]) => (
        <label key={key} className="hx-check">
          <input type="checkbox" checked={display[key]} onChange={(e) => setDisplay({ [key]: e.target.checked })} />
          <span>
            <T>{text}</T>
          </span>
        </label>
      ))}
      <div className="hx-pop-title">
        <T>详情位置</T>
      </div>
      <div className="hx-density" role="radiogroup" aria-label={t('详情位置')}>
        {places.map(([place, text]) => (
          <button
            key={place}
            type="button"
            role="radio"
            aria-checked={ui.prefs.historyLayout === place}
            data-testid={'history-layout-' + place}
            onClick={() => {
              // The panes move, and the button this hangs from with them.
              close()
              ui.save({ historyLayout: place })
            }}
          >
            <T>{text}</T>
          </button>
        ))}
      </div>
      <div className="hx-pop-title">
        <T>行高</T>
      </div>
      <div className="hx-density" role="radiogroup" aria-label={t('行高')}>
        {DENSITIES.map((d) => (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={display.density === d}
            data-testid={'history-density-' + d}
            onClick={() => setDisplay({ density: d })}
          >
            <T>{densityNames[d]}</T>
          </button>
        ))}
      </div>
      <div className="hx-pop-title">
        <T>分支：跳转、收藏或隐藏</T>
        {!!display.hidden.length && (
          <button type="button" className="hx-link" onClick={() => setDisplay({ hidden: [] })}>
            <T>恢复显示全部</T>
          </button>
        )}
      </div>
      <BranchPicker
        names={branches}
        first={display.favorite}
        empty={t('没有分支')}
        row={(name) => {
          const hidden = display.hidden.includes(name)
          const favorite = display.favorite.includes(name)
          return (
            <div className="hx-branch" data-hidden={hidden || undefined}>
              <button type="button" className="hx-item" {...tip(t('跳到 {name}', { name }))} onClick={() => go({ kind: 'branch', value: name })}>
                <span>{name}</span>
              </button>
              <button
                type="button"
                className="hx-mini"
                aria-pressed={favorite}
                aria-label={t('收藏 {name}', { name })}
                {...tip(favorite ? t('取消收藏') : t('收藏：排在分支筛选最前，并占用最先的分支线'))}
                onClick={(e) => {
                  if (!favorite) sparkle(e.currentTarget)
                  setDisplay({ favorite: flip(display.favorite, name) })
                }}
              >
                <IconStar />
              </button>
              <button
                type="button"
                className="hx-mini"
                aria-pressed={hidden}
                aria-label={t('隐藏 {name}', { name })}
                {...tip(hidden ? t('取消隐藏') : t('隐藏：历史中不再显示只属于它的提交'))}
                onClick={() => setDisplay({ hidden: flip(display.hidden, name) })}
              >
                <Glyph name={hidden ? 'eyeOff' : 'eye'} />
              </button>
            </div>
          )
        }}
      />
    </div>
  )
}
