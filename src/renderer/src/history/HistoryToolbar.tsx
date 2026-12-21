// Owner: R3. The history's search box, filter panel and active filter chips.
import { useState } from 'react'
import { GitBranch, Search, SlidersHorizontal, X } from 'lucide-react'
import { Lbl, plainLabel, Select, type Label } from '../components'
import { readStored } from '../persist'
import { T, useTx, useTxPrimary } from '../i18n'

export type Filters = { query: string; author: string; path: string; days: number; current: boolean }
export const blank: Filters = { query: '', author: '', path: '', days: 0, current: false }
export const looksLikeHash = (v: string) => /^[0-9a-f]{7,40}$/i.test(v.trim())
/** Saved filters of a repository, kept only if every field has the right type. */
export function savedFilters(id: string): Filters {
  const v = readStored<Partial<Filters>>('history:' + id, {})
  return {
    query: typeof v.query === 'string' ? v.query : '',
    author: typeof v.author === 'string' ? v.author : '',
    path: typeof v.path === 'string' ? v.path : '',
    days: typeof v.days === 'number' ? v.days : 0,
    current: v.current === true,
  }
}
export const periods = [
  { value: 0, label: '不限时间' },
  { value: 1, label: '24 小时内' },
  { value: 7, label: '7 天内' },
  { value: 30, label: '30 天内' },
  { value: 365, label: '一年内' },
]

/** One active filter: its name (for its clear button) and the text its chip shows. */
export type ActiveFilter = { name: string; chip: Label }

export function HistoryToolbar({
  input,
  setInput,
  filters,
  active,
  apply,
  setScope,
  submit,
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
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const [panel, setPanel] = useState(false)
  return (
    <>
        <form
          className="ws-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            setPanel(false)
            submit()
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
              if (!e.target.value && filters.query) close(apply, { ...input, query: '' })
            }}
          />
          <button
            type="button"
            className="ws-tool"
            aria-pressed={filters.current}
            title={filters.current ? t('正在只看当前分支，点击恢复所有分支') : t('只看当前分支的提交')}
            aria-label={t('仅当前分支')}
            onClick={() => close(apply, { ...input, current: !filters.current })}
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
                <Select label={t('时间范围')} value={input.days} options={periods} onChange={(days) => close(apply, { ...input, days })} />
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
                    close(apply, { ...filters, ...patch })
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
                close(apply, blank)
              }}
            >
              <T>全部清除</T>
            </button>
          </div>
        )}
  
    </>
  )
  /** Closes the filter panel, then runs `fn`. */
  function close(fn: (next: Filters) => void, next: Filters) {
    setPanel(false)
    fn(next)
  }
}
