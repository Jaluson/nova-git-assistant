import { useEffect, useState } from 'react'
import { type Filters, periods } from '@/git/filters'
import { IconChevronRight } from '@/icons'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { Calendar } from '@/ui/Calendar'
import { Select } from '@/ui/Select'

/** Most entries of a list shown at once; typing narrows it. */
const LISTED = 40
/** The entry of the time list that opens a range of days. */
const CUSTOM = -1
/** The most branches one query takes (shared/ipc.ts). */
const BRANCHES = 50

type Person = { name: string; email: string }

/** What the history is narrowed by. Lists and dates apply as they are picked; typed fields on 应用 or Enter. */
export function FilterPanel({
  input,
  setInput,
  filters,
  apply,
  close,
  branches,
  scope = [],
  setScope,
  repos,
  loadAuthors,
}: {
  input: Filters
  setInput: (next: Filters) => void
  filters: Filters
  apply: (next: Filters) => void
  /** Applies and puts the panel away. */
  close: (next: Filters) => void
  branches: string[]
  scope?: string[]
  setScope?: (names?: string[]) => void
  repos: { id: string; name: string }[]
  loadAuthors: () => Promise<Person[]>
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const ranged = !!(filters.since || filters.until)
  const [custom, setCustom] = useState(ranged)
  return (
    <>
      {setScope && (
        <Ticks
          title="分支"
          none="全部分支"
          limit={BRANCHES}
          choices={branches.map((name) => ({ value: name, label: name }))}
          chosen={scope}
          onChange={(names) => {
            setScope(names.length ? names : undefined)
            if (names.length && filters.current) apply({ ...input, current: false })
          }}
        />
      )}
      {repos.length > 1 && (
        <Ticks
          title="仓库"
          none="当前仓库"
          choices={repos.map((r) => ({ value: r.id, label: r.name }))}
          chosen={filters.repos}
          onChange={(ids) => apply({ ...input, repos: ids })}
        />
      )}
      <label className="hx-check">
        <input
          type="checkbox"
          checked={filters.current}
          onChange={(e) => {
            // Chosen branches would win over it.
            if (e.target.checked) setScope?.(undefined)
            close({ ...input, current: e.target.checked })
          }}
        />
        <span>
          <T>仅当前分支</T>
        </span>
      </label>
      <Author
        value={input.author}
        load={loadAuthors}
        type={(author) => setInput({ ...input, author })}
        pick={(author) => apply({ ...input, author })}
      />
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
        <Select
          label={t('时间范围')}
          value={custom ? CUSTOM : input.days}
          options={[...periods, { value: CUSTOM, label: '自定义范围' }]}
          onChange={(days) => {
            setCustom(days === CUSTOM)
            if (days !== CUSTOM) close({ ...input, days, since: '', until: '' })
          }}
        />
        <button className="primary">
          <T>应用</T>
        </button>
      </div>
      {custom && <Range since={input.since} until={input.until} set={(since, until) => apply({ ...input, days: 0, since, until })} />}
    </>
  )
}

/** A section that folds away: a list to tick any number of, under a line saying how many are. */
function Ticks({
  title,
  none,
  choices,
  chosen,
  limit = Infinity,
  onChange,
}: {
  title: string
  none: string
  choices: { value: string; label: string }[]
  chosen: string[]
  limit?: number
  onChange: (values: string[]) => void
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const [needle, setNeedle] = useState('')
  const q = needle.trim().toLowerCase()
  // What is ticked stays listed however long the list is.
  const shown = choices.filter((c) => !q || c.label.toLowerCase().includes(q)).filter((c, i) => i < LISTED || chosen.includes(c.value))
  return (
    <details className="hx-multi">
      <summary>
        <IconChevronRight aria-hidden="true" />
        <span>
          <T>{title}</T>
        </span>
        <small>{chosen.length ? t('所选 {count} 个', { count: chosen.length }) : t(none)}</small>
      </summary>
      {choices.length > 8 && (
        <input type="search" value={needle} aria-label={t(title)} placeholder={tp('输入以缩小范围')} onChange={(e) => setNeedle(e.target.value)} />
      )}
      <ul>
        {shown.map((c) => {
          const on = chosen.includes(c.value)
          return (
            <li key={c.value}>
              <label className="hx-check">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && chosen.length >= limit}
                  onChange={() => onChange(on ? chosen.filter((v) => v !== c.value) : [...chosen, c.value])}
                />
                <span>{c.label}</span>
              </label>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

/** The author field with the people of the latest commits under it, as far as they match what is typed. */
function Author({
  value,
  load,
  type,
  pick,
}: {
  value: string
  load: () => Promise<Person[]>
  type: (value: string) => void
  pick: (name: string) => void
}) {
  const tp = useTxPrimary()
  const [people, setPeople] = useState<Person[]>([])
  useEffect(() => {
    let live = true
    load().then(
      (list) => live && setPeople(list),
      // Without the list the field still takes any name.
      () => {},
    )
    return () => void (live = false)
  }, [])
  const q = value.trim().toLowerCase()
  const found = people.some((p) => p.name === value) ? [] : people.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(q)).slice(0, 5)
  return (
    <div className="hx-author">
      <label>
        <span>
          <T>作者</T>
        </span>
        <input value={value} maxLength={256} placeholder={tp('姓名或邮箱的一部分')} onChange={(e) => type(e.target.value)} />
      </label>
      {!!found.length && (
        <ul>
          {found.map((p) => (
            <li key={p.email}>
              <button type="button" className="hx-item" onClick={() => pick(p.name)}>
                <span>{p.name}</span>
                <small>{p.email}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A first and a last day, each picked in the one calendar. */
function Range({ since, until, set }: { since: string; until: string; set: (since: string, until: string) => void }) {
  const t = useTx()
  const [end, setEnd] = useState<'since' | 'until'>('since')
  const value = end === 'since' ? since : until
  return (
    <div className="hx-range">
      <small>
        <T>按提交时间筛选，变基或修订过的提交以改写那天计</T>
      </small>
      <div>
        {(['since', 'until'] as const).map((which) => (
          <button key={which} type="button" className="secondary" aria-pressed={end === which} onClick={() => setEnd(which)}>
            {t(which === 'since' ? '起始' : '结束')} {(which === 'since' ? since : until) || t('不限')}
          </button>
        ))}
      </div>
      <Calendar
        key={end}
        max={new Date().toLocaleDateString('sv')}
        selected={value || undefined}
        pick={(day) => {
          // A day past the other end lets go of that end.
          if (end === 'since') {
            set(day, until && until < day ? '' : until)
            setEnd('until')
          } else set(since > day ? '' : since, day)
        }}
      />
    </div>
  )
}
