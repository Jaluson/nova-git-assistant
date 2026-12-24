import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { dateText, fullTime } from '@/lib/format'
import { EmptyState } from '@/ui/EmptyState'
import { MoreRows } from '@/ui/MoreRows'
import { Ago } from '@/ui/Ago'
import { tip } from '@/ui/Tooltip'
import { FloatGlass, Glass } from '@/ui/Glass'
import { useFadeAway } from '@/motion/presence'
import { NoCommitsArt } from '@/art'
import { blank, type Filters } from '@/git/filters'
import { useRead } from '@/git/useRead'
import { FileIcon } from '@/git/FileIcon'
import { PathLabel } from '@/git/PathLabel'
import { type Day, monthMarks, weeksOf } from './activity'

/** Where a click leads: the history with these filters, limited to a branch, or at a commit. */
export type InsightTarget = { filters?: Filters; branch?: string; hash?: string }

const day = (date: string) => new Date(date + 'T12:00:00')

/** A year of commits, one cell a day, darker with more commits. One tab stop; the arrow keys move between days. */
function Activity({ days, open }: { days: { date: string; count: number; hash: string }[]; open: (d: Day) => void }) {
  const t = useTx()
  const weeks = useMemo(() => weeksOf(days), [days])
  const marks = useMemo(() => monthMarks(weeks), [weeks])
  const [at, setAt] = useState<[number, number]>(() => [weeks.length - 1, weeks.at(-1)!.length - 1])
  const [tip, setTip] = useState<{ day: Day; x: number; y: number }>()
  const grid = useRef<HTMLDivElement>(null)
  const drawnTip = useFadeAway(tip)
  const text = (d: Day) => {
    const date = dateText(day(d.date), { dateStyle: 'medium' })
    return d.count ? t('{date}：{count} 次提交', { date, count: d.count }) : t('{date}：没有提交', { date })
  }
  const show = (cell: HTMLElement, d: Day) => {
    const box = cell.closest('.in-activity')!.getBoundingClientRect()
    const r = cell.getBoundingClientRect()
    setTip({ day: d, x: Math.max(80, Math.min(box.width - 80, r.left - box.left + r.width / 2)), y: r.top - box.top })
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
    <div className="in-activity" data-glass="thick">
      <Glass />
      <div className="in-weekdays" aria-hidden="true">
        {[0, 2, 4].map((d) => (
          <span key={d} style={{ gridRow: d + 1 }}>
            {dateText(day(weeks[0][d].date), { weekday: 'narrow' })}
          </span>
        ))}
      </div>
      <div className="in-weeks" onScroll={() => setTip(undefined)}>
        <div className="in-months" aria-hidden="true">
          {marks.map((m) => (
            <span key={m.week} style={{ gridColumn: m.week + 1 }}>
              {dateText(day(m.date), { month: 'short' })}
            </span>
          ))}
        </div>
        <div
          className="in-days"
          ref={grid}
          role="group"
          aria-label={t('近一年每天的提交数')}
          onKeyDown={move}
          onMouseLeave={() => setTip(undefined)}
          onBlur={() => setTip(undefined)}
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
      <div className="in-scale" aria-hidden="true">
        <T>少</T>
        {[0, 1, 2, 3, 4].map((level) => (
          <i key={level} data-level={level} />
        ))}
        <T>多</T>
      </div>
      {drawnTip.shown && (
        <div
          className="in-tip float"
          data-fade
          data-leaving={drawnTip.leaving || undefined}
          role="presentation"
          style={{ left: drawnTip.shown.x, top: drawnTip.shown.y }}
        >
          <FloatGlass />
          <span>{text(drawnTip.shown.day)}</span>
        </div>
      )}
    </div>
  )
}

function Table<R>({ title, note, rows, empty, row }: { title: string; note: string; rows: R[]; empty: string; row: (r: R) => ReactNode }) {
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
          {shown.map((r, i) => (
            <li key={i}>{row(r)}</li>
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
      <Activity days={data.days} open={(d) => open({ hash: d.hash })} />
      <div className="in-tables">
        <Table
          title="常改的文件"
          note="近 90 天"
          rows={data.files}
          empty="近 90 天没有改动。"
          row={(f) => (
            <button {...tip(t('查看 {name} 的提交', { name: f.path }))} onClick={() => open({ filters: { ...blank, path: f.path, current: true } })}>
              <FileIcon path={f.path} />
              <PathLabel path={f.path} />
              <b>{f.count}</b>
            </button>
          )}
        />
        <Table
          title="贡献者"
          note="近一年"
          rows={data.authors}
          empty="近一年没有提交。"
          row={(a) => (
            <button
              {...tip([t('查看 {name} 的提交', { name: a.name }), fullTime(a.last)].join('\n'))}
              onClick={() => open({ filters: { ...blank, author: a.name, days: 365, current: true } })}
            >
              <span className="in-name">{a.name}</span>
              <small>
                <Ago date={a.last} />
              </small>
              <b>{a.count}</b>
            </button>
          )}
        />
        <Table
          title="近期分支"
          note="本地分支"
          rows={branches}
          empty="没有本地分支。"
          row={(b) => (
            <button {...tip(t('查看 {name} 的提交', { name: b.name }))} onClick={() => open({ branch: b.name })}>
              <span className="in-name">{b.name}</span>
              <small>
                <Ago date={b.date} />
              </small>
            </button>
          )}
        />
      </div>
    </div>
  )
}
