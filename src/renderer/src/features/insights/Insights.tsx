import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { branchKey, dateText, fullTime } from '@/lib/format'
import { EmptyState } from '@/ui/EmptyState'
import { MoreRows } from '@/ui/MoreRows'
import { Ago } from '@/ui/Ago'
import { Avatar } from '@/ui/Avatar'
import { Pulse } from '@/ui/Pulse'
import { useBeats } from '@/git/useBeats'
import { tip } from '@/ui/Tooltip'
import { FloatGlass, Glass } from '@/ui/Glass'
import { Segmented } from '@/ui/Segmented'
import { sinkReplaced, useFadeAway } from '@/motion/presence'
import { NoCommitsArt } from '@/art'
import { blank, type Filters } from '@/git/filters'
import { useRead } from '@/git/useRead'
import { FileIcon } from '@/git/FileIcon'
import { PathLabel } from '@/git/PathLabel'
import { type Day, type LevelRange, type Month, levelRanges, monthMarks, monthsCsv, monthsOf, weeksOf } from './activity'
import { useLivingWave } from './wave'

/** Where a click leads: the history with these filters, limited to a branch, or at a commit. */
export type InsightTarget = { filters?: Filters; branch?: string; hash?: string }

const day = (date: string) => new Date(date + 'T12:00:00')

/** A year of commits, one cell a day, darker with more commits. One tab stop; the arrow keys move between days. */
function Heat({
  weeks,
  scale,
  amount,
  open,
}: {
  weeks: Day[][]
  scale: LevelRange[]
  amount: (r: LevelRange) => string
  open: (d: Day) => void
}) {
  const t = useTx()
  const marks = useMemo(() => monthMarks(weeks), [weeks])
  const [at, setAt] = useState<[number, number]>(() => [weeks.length - 1, weeks.at(-1)!.length - 1])
  const [hint, setHint] = useState<{ day: Day; x: number; y: number }>()
  const grid = useRef<HTMLDivElement>(null)
  const sea = useRef<HTMLCanvasElement>(null)
  useLivingWave(sea, grid, weeks)
  const drawnTip = useFadeAway(hint)
  const card = useRef<HTMLDivElement>(null)
  const hold = useCallback((el: HTMLDivElement | null) => {
    card.current = el
    return sinkReplaced(el)
  }, [])
  // Above its cell and, by its own width, whole inside the panel: a card over the edge would make the page scroll sideways.
  useLayoutEffect(() => {
    const el = card.current
    if (!el || !drawnTip.shown) return
    const { x, y } = drawnTip.shown
    el.style.left = Math.max(0, Math.min(el.parentElement!.clientWidth - el.offsetWidth, x - el.offsetWidth / 2)) + 'px'
    el.style.top = y - el.offsetHeight - 6 + 'px'
  })
  const text = (d: Day) => {
    const date = dateText(day(d.date), { dateStyle: 'medium' })
    return d.count ? t('{date}：{count} 次提交', { date, count: d.count }) : t('{date}：没有提交', { date })
  }
  const show = (cell: HTMLElement, d: Day) => {
    const box = cell.closest('.in-activity')!.getBoundingClientRect()
    const r = cell.getBoundingClientRect()
    setHint({ day: d, x: r.left - box.left + r.width / 2, y: r.top - box.top })
  }
  const move = (e: KeyboardEvent) => {
    const [dw, dd] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? []
    if (dw === undefined || dd === undefined) return
    e.preventDefault()
    const w = Math.max(0, Math.min(weeks.length - 1, at[0] + dw))
    const d = Math.max(0, Math.min(weeks[w].length - 1, at[1] + dd))
    setAt([w, d])
    grid.current!.querySelector<HTMLElement>(`[data-at="${w}-${d}"]`)?.focus()
  }
  return (
    <>
      <div className="in-weekdays" aria-hidden="true">
        {[0, 2, 4].map((d) => (
          <span key={d} style={{ gridRow: d + 1 }}>
            {dateText(day(weeks[0][d].date), { weekday: 'narrow' })}
          </span>
        ))}
      </div>
      <div className="in-weeks" onScroll={() => setHint(undefined)}>
        <div className="in-months" aria-hidden="true">
          {marks.map((m) => (
            <span key={m.week} style={{ gridColumn: m.week + 1 }}>
              {dateText(day(m.date), { month: 'short' })}
            </span>
          ))}
        </div>
        <div className="in-field">
          <canvas ref={sea} aria-hidden="true" />
          <div
            className="in-days"
            ref={grid}
            role="group"
            aria-label={t('近一年每天的提交数')}
            onKeyDown={move}
            onMouseLeave={() => setHint(undefined)}
            onBlur={() => setHint(undefined)}
          >
            {weeks.map((week, w) =>
              week.map((d, i) => (
                <button
                  key={d.date}
                  data-at={`${w}-${i}`}
                  data-level={d.level}
                  style={{ gridColumn: w + 1, gridRow: i + 1 }}
                  tabIndex={w === at[0] && i === at[1] ? 0 : -1}
                  aria-label={text(d)}
                  aria-disabled={!d.count}
                  onMouseEnter={(e) => show(e.currentTarget, d)}
                  onFocus={(e) => {
                    setAt([w, i])
                    show(e.currentTarget, d)
                  }}
                  onClick={() => d.count && open(d)}
                />
              )),
            )}
          </div>
        </div>
      </div>
      <div className="in-scale" role="group" aria-label={t('颜色表示每天的提交数')}>
        <T>少</T>
        {scale.map((r) => (
          <i key={r.level} data-level={r.level} role="img" aria-label={amount(r)} {...tip(amount(r))} />
        ))}
        <T>多</T>
      </div>
      {drawnTip.shown && (
        <div
          key={drawnTip.shown.day.date}
          ref={hold}
          className="in-tip float"
          data-fade
          data-leaving={drawnTip.leaving || undefined}
          role="presentation"
        >
          <FloatGlass />
          <span>{text(drawnTip.shown.day)}</span>
        </div>
      )}
    </>
  )
}

/** The same year by month: the commits of each and the days with any, for those who read numbers rather than colours. */
function Months({ months }: { months: Month[] }) {
  return (
    <table className="in-monthly">
      <caption>
        <T>按月汇总</T>
      </caption>
      <thead>
        <tr>
          <th scope="col">
            <T>月份</T>
          </th>
          <th scope="col">
            <T>提交数</T>
          </th>
          <th scope="col">
            <T>活跃天数</T>
          </th>
        </tr>
      </thead>
      <tbody>
        {months.map((m) => (
          <tr key={m.month}>
            <th scope="row">{dateText(day(m.month + '-01'), { year: 'numeric', month: 'short' })}</th>
            <td>{m.commits}</td>
            <td>{m.active}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** How long the copy button says it copied. */
const COPIED_MS = 1400

/** Copies the monthly table as CSV; the button says so for a moment. */
function CopyCsv({ csv }: { csv: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(csv)
    } catch {
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }
  return (
    <button type="button" className="secondary" aria-live="polite" onClick={copy}>
      {copied ? <T>已复制</T> : <T>复制为 CSV</T>}
    </button>
  )
}

/** The year of commits, as a chart or, on request, a table by month. */
function Activity({ days, open }: { days: { date: string; count: number; hash: string }[]; open: (d: Day) => void }) {
  const t = useTx()
  const weeks = useMemo(() => weeksOf(days), [days])
  const months = useMemo(() => monthsOf(weeks), [weeks])
  const scale = useMemo(() => levelRanges(days.map((d) => d.count)), [days])
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const amount = (r: LevelRange) =>
    r.from === r.to
      ? t('{count} 次提交', { count: r.from })
      : r.to === Infinity
        ? t('{count} 次及以上', { count: r.from })
        : t('{from}–{to} 次提交', { from: r.from, to: r.to })
  const csv = useMemo(() => monthsCsv(months, [t('月份'), t('提交数'), t('活跃天数')]), [months, t])
  return (
    <div className="in-activity" data-glass="thick">
      <Glass />
      <div className="in-bar">
        <span className="in-basis">
          <T>按提交者日期统计，本地时区</T>
        </span>
        {view === 'table' && <CopyCsv csv={csv} />}
        <Segmented
          label={t('活跃度的显示方式')}
          value={view}
          onChange={(next) => setView(next)}
          options={[
            ['chart', '图表'],
            ['table', '表格'],
          ]}
        />
      </div>
      {view === 'chart' ? <Heat weeks={weeks} scale={scale} amount={amount} open={open} /> : <Months months={months} />}
    </div>
  )
}

function Table<R>({
  title,
  note,
  rows,
  id,
  empty,
  row,
}: {
  title: string
  note: string
  rows: R[]
  id: (r: R) => string
  empty: string
  row: (r: R) => ReactNode
}) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, 10)
  return (
    <section className="in-table" data-glass="thick">
      <Glass />
      <h3>
        <T>{title}</T>
        <small>
          <T>{note}</T>
        </small>
      </h3>
      {rows.length ? (
        <ul>
          {shown.map((r) => (
            <li key={id(r)}>{row(r)}</li>
          ))}
        </ul>
      ) : (
        <p>
          <T>{empty}</T>
        </p>
      )}
      {rows.length > shown.length && (
        <MoreRows within=".in-table" row="li button" at={shown.length} expand={() => setAll(true)}>
          <T vars={{ count: rows.length }}>{'显示全部 {count} 项'}</T>
        </MoreRows>
      )}
    </section>
  )
}

/** What has been going on in the repository: commits per day, people, files and branches, each leading to its history. */
export function Insights({ id, status, open }: { id: string; status: Status; open: (to: InsightTarget) => void }) {
  const t = useTx()
  const { data, message } = useRead(id, status, { op: 'insights' }, 'rows')
  const beats = useBeats(id, status)
  const latelyOn = (name: string) => beats.get(branchKey({ name, remote: false }))
  const branches = useMemo(
    () => status.branches.filter((b) => !b.remote).sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || (a.name < b.name ? -1 : 1)),
    [status.branches],
  )
  if (!data)
    return (
      <div className="in-blank" data-glass="thick">
        <Glass />
        {message}
      </div>
    )
  if (!data.total && !branches.length)
    return (
      <div className="in-blank" data-glass="thick">
        <Glass />
        <EmptyState
          icon={<NoCommitsArt />}
          title={<T>还没有提交</T>}
          text={<T>有了提交之后，这里会显示活跃度、贡献者和常改的文件。</T>}
        />
      </div>
    )
  // The most changed file, which the others are shown against (styles/ambient.css).
  const hottest = Math.max(1, ...data.files.map((f) => f.count))
  return (
    <div className="in-root" data-testid="insights">
      <p className="in-summary">
        <T vars={{ branch: status.detached ? 'HEAD' : status.branch, count: data.total, people: data.authors.length }}>
          {'{branch} 近一年有 {count} 次提交，来自 {people} 位作者'}
        </T>
        {data.more && (
          <small>
            <T>提交太多，只统计了最近的一部分</T>
          </small>
        )}
      </p>
      {data.total ? (
        <Activity days={data.days} open={(d) => open({ hash: d.hash })} />
      ) : (
        <section className="in-quiet" data-glass="thick">
          <Glass />
          <T>近一年没有提交，活跃度暂不显示。</T>
        </section>
      )}
      <div className="in-tables">
        <Table
          title="常改的文件"
          note="近 90 天"
          rows={data.files}
          id={(f) => f.path}
          empty="近 90 天没有改动。"
          row={(f) => (
            <button
              {...tip(t('查看 {name} 的提交', { name: f.path }))}
              style={{ '--heat': f.count / hottest } as CSSProperties}
              onClick={() => open({ filters: { ...blank, path: f.path, current: true } })}
            >
              <FileIcon path={f.path} />
              <PathLabel path={f.path} />
              <b>{t('{count} 次提交', { count: f.count })}</b>
              <i className="in-heat" aria-hidden="true" />
            </button>
          )}
        />
        <Table
          title="贡献者"
          note="近一年"
          rows={data.authors}
          id={(a) => a.name}
          empty="近一年没有提交。"
          row={(a) => (
            <button
              {...tip([t('查看 {name} 的提交', { name: a.name }), t('近 30 天 {count} 次提交', { count: a.recent }), fullTime(a.last)].join('\n'))}
              onClick={() => open({ filters: { ...blank, author: a.name, days: 365, current: true } })}
            >
              <Avatar name={a.name} small />
              <span className="in-name">{a.name}</span>
              <small>
                <Ago date={a.last} />
              </small>
              <b>{t('{count} 次提交', { count: a.count })}</b>
            </button>
          )}
        />
        <Table
          title="近期分支"
          note="本地分支"
          rows={branches}
          id={(b) => b.name}
          empty="没有本地分支。"
          row={(b) => (
            <button
              {...tip([t('查看 {name} 的提交', { name: b.name }), t('近 30 天 {count} 次提交', { count: latelyOn(b.name) ?? 0 })].join('\n'))}
              onClick={() => open({ branch: b.name })}
            >
              <span className="in-name">{b.name}</span>
              <small>
                <Ago date={b.date} />
              </small>
              <Pulse commits={latelyOn(b.name)} />
            </button>
          )}
        />
      </div>
    </div>
  )
}
