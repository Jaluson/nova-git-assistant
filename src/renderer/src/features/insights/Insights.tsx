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
import { Glass } from '@/ui/Glass'
import { scrollEdges } from '@/motion/edges'
import { sinkReplaced, useFadeAway } from '@/motion/presence'
import { arriveParts } from '@/motion/enter'
import { MOTION, reducedMotion } from '@/motion/timing'
import { HoverSurface, useReach } from '@/ui/Hover'
import { NoCommitsArt } from '@/art'
import { blank, type Filters } from '@/git/filters'
import { useRead } from '@/git/useRead'
import { FileIcon } from '@/git/FileIcon'
import { PathLabel } from '@/git/PathLabel'
import { type Day, figuresOf, type LevelRange, levelRanges, monthMarks, weeksOf } from './activity'
import { useLivingWave } from './wave'

/** Where a click leads: the history with these filters, limited to a branch, or at a commit. */
export type InsightTarget = { filters?: Filters; branch?: string; hash?: string }

const day = (date: string) => new Date(date + 'T12:00:00')

/** A year of commits, one cell a day, darker with more commits. One tab stop; the arrow keys move between days. */
function Heat({ weeks, open }: { weeks: Day[][]; open: (d: Day) => void }) {
  const t = useTx()
  const marks = useMemo(() => monthMarks(weeks), [weeks])
  const [at, setAt] = useState<[number, number]>(() => [weeks.length - 1, weeks.at(-1)!.length - 1])
  const [hint, setHint] = useState<{ day: Day; x: number; y: number }>()
  const grid = useRef<HTMLDivElement>(null)
  const sea = useRef<HTMLCanvasElement>(null)
  useLivingWave(sea, grid, weeks)
  const drawnTip = useFadeAway(hint)
  const reach = useReach()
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
    if (hint?.day.date === d.date) return reach.stay()
    const box = cell.closest('.in-activity')!.getBoundingClientRect()
    const r = cell.getBoundingClientRect()
    const next = { day: d, x: r.left - box.left + r.width / 2, y: r.top - box.top }
    reach.move(() => setHint(next))
  }
  const hide = () => reach.move(() => setHint(undefined))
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
      <div
        className="in-weeks"
        onScroll={() => {
          reach.reset()
          setHint(undefined)
        }}
      >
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
            onMouseLeave={hide}
            onBlur={hide}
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
      {drawnTip.shown && (
        <HoverSurface
          reach={reach}
          inline
          onLeave={hide}
          key={drawnTip.shown.day.date}
          ref={hold}
          className="in-tip"
          data-fade
          data-leaving={drawnTip.leaving || undefined}
          role="presentation"
        >
          <span>{text(drawnTip.shown.day)}</span>
        </HoverSurface>
      )}
    </>
  )
}

/** The repositories whose numbers have counted up already: once is a greeting, more is noise. */
const counted = new Set<string>()

/** A number that counts up to `value` the first time the overview of a repository shows. */
function Count({ value, from }: { value: number; from: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const fresh = useRef(from)
  // The text is written here alone, never by React: while counting it would be writing to a node no longer there.
  useLayoutEffect(() => {
    const el = ref.current!
    if (!fresh.current || reducedMotion() || value < 2) return void (el.textContent = String(value))
    const start = performance.now()
    let frame = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / MOTION.view)
      el.textContent = String(Math.round(value * (1 - (1 - t) ** 3)))
      if (t < 1) frame = requestAnimationFrame(step)
      else fresh.current = false
    }
    el.textContent = '0'
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return <span ref={ref} />
}

function Figures({ id, days }: { id: string; days: { date: string; count: number }[] }) {
  const t = useTx()
  const { recent, before, active, streak, peak } = useMemo(() => figuresOf(days), [days])
  const [fresh] = useState(() => !counted.has(id))
  useEffect(() => void counted.add(id), [id])
  const change = recent - before
  const each: [label: string, value: number, note?: ReactNode][] = [
    ['近 30 天提交', recent, !!before && t('较前 30 天 {delta}', { delta: (change > 0 ? '+' : change < 0 ? '−' : '±') + Math.abs(change) })],
    ['有提交的天数', active],
    ['最长连续天数', streak],
    ['单日最多提交', peak?.count ?? 0, peak && dateText(day(peak.date), { dateStyle: 'medium' })],
  ]
  return (
    <dl className="in-figures">
      {each.map(([label, value, note]) => (
        <div key={label}>
          <dt>
            <T>{label}</T>
          </dt>
          <dd>
            <b>
              <Count value={value} from={fresh} />
            </b>
            {note && <small>{note}</small>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** The year of commits: what it comes to, then day by day. */
function Activity({
  id,
  summary,
  days,
  open,
}: {
  id: string
  summary: ReactNode
  days: { date: string; count: number; hash: string }[]
  open: (d: Day) => void
}) {
  const t = useTx()
  const weeks = useMemo(() => weeksOf(days), [days])
  const scale = useMemo(() => levelRanges(days.map((d) => d.count)), [days])
  const amount = (r: LevelRange) =>
    r.from === r.to
      ? t('{count} 次提交', { count: r.from })
      : r.to === Infinity
        ? t('{count} 次及以上', { count: r.from })
        : t('{from}–{to} 次提交', { from: r.from, to: r.to })
  return (
    <div className="in-activity" data-glass="thick">
      <Glass />
      <div className="in-head">
        {summary}
        <span className="in-basis">
          <T>按提交者日期统计，本地时区</T>
        </span>
        <div className="in-scale" role="group" aria-label={t('颜色表示每天的提交数')}>
          <T>少</T>
          {scale.map((r) => (
            <i key={r.level} data-level={r.level} role="img" aria-label={amount(r)} {...tip(amount(r))} />
          ))}
          <T>多</T>
        </div>
      </div>
      <Figures id={id} days={days} />
      <Heat weeks={weeks} open={open} />
    </div>
  )
}

function Table<R>({
  title,
  note,
  unit,
  rows,
  id,
  empty,
  row,
}: {
  title: string
  note: string
  /** What the numbers of the rows count. */
  unit?: string
  rows: R[]
  id: (r: R) => string
  empty: string
  row: (r: R, at: number) => ReactNode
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
          {unit && (
            <>
              {' · '}
              <T>{unit}</T>
            </>
          )}
        </small>
      </h3>
      {rows.length ? (
        <ul ref={scrollEdges} data-edges>
          {shown.map((r, at) => (
            <li key={id(r)}>{row(r, at)}</li>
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
  const root = useRef<HTMLDivElement>(null)
  // Read after the view had come in: its sheets then come one after another, as a view's do (motion/enter.ts).
  const waited = useRef(!data)
  useLayoutEffect(() => {
    if (!data || !waited.current || !root.current) return
    waited.current = false
    if (!reducedMotion()) arriveParts([...root.current.querySelectorAll('[data-glass]')])
  }, [data])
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
  const summary = (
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
  )
  const busiest = Math.max(1, ...data.authors.map((a) => a.count))
  /** Its share of the largest of its list, as a short bar beside the number. */
  const share = (count: number, most: number, row: number) => (
    <>
      <i className="in-bar" aria-hidden="true" style={{ '--share': count / most, '--row': row } as CSSProperties}>
        <i />
      </i>
      <b aria-hidden="true">{count}</b>
      <span className="sr-only">
        <T vars={{ count }}>{'{count} 次提交'}</T>
      </span>
    </>
  )
  return (
    <div className="in-root" data-testid="insights" ref={root}>
      {data.total ? (
        <Activity key={id} id={id} summary={summary} days={data.days} open={(d) => open({ hash: d.hash })} />
      ) : (
        <section className="in-quiet" data-glass="thick">
          <Glass />
          {summary}
          <T>近一年没有提交，活跃度暂不显示。</T>
        </section>
      )}
      <div className="in-tables">
        <Table
          title="常改的文件"
          note="近 90 天"
          unit="提交数"
          rows={data.files}
          id={(f) => f.path}
          empty="近 90 天没有改动。"
          row={(f, row) => (
            <button
              {...tip(t('查看 {name} 的提交', { name: f.path }))}
              style={{ '--heat': f.count / hottest } as CSSProperties}
              onClick={() => open({ filters: { ...blank, path: f.path, current: true } })}
            >
              <FileIcon path={f.path} />
              <PathLabel path={f.path} />
              {share(f.count, hottest, row)}
            </button>
          )}
        />
        <Table
          title="贡献者"
          note="近一年"
          unit="提交数"
          rows={data.authors}
          id={(a) => a.name}
          empty="近一年没有提交。"
          row={(a, row) => (
            <button
              className="in-person"
              {...tip([t('查看 {name} 的提交', { name: a.name }), t('近 30 天 {count} 次提交', { count: a.recent }), fullTime(a.last)].join('\n'))}
              onClick={() => open({ filters: { ...blank, author: a.name, days: 365, current: true } })}
            >
              <Avatar name={a.name} small />
              <span className="in-name">{a.name}</span>
              <small>
                <Ago date={a.last} />
              </small>
              {share(a.count, busiest, row)}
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
