import { isoDay, yearStart } from '@shared/year'

export { isoDay }

// The year of commits as weeks of days, for the activity chart. Pure functions.
export type Day = {
  /** YYYY-MM-DD, local time. */
  date: string
  count: number
  /** 0 (no commits) to 4. */
  level: number
  /** The day's last commit; '' without one. */
  hash: string
}

/** Upper bounds of levels 1 to 3: the quartiles of the days with commits, so one huge day does not flatten the rest. */
export function bounds(counts: number[]): [number, number, number] {
  const sorted = counts.filter((n) => n > 0).sort((a, b) => a - b)
  const at = (part: number) => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0
  return [at(0.25), at(0.5), at(0.75)]
}

/** The colour level of a day with `n` commits, given the bounds of levels 1 to 3. */
export function levelOf(n: number, [low, mid, high]: [number, number, number]): number {
  return !n ? 0 : n <= low ? 1 : n <= mid ? 2 : n <= high ? 3 : 4
}

/** A colour level and the commits a day needs for it: `from` and `to` inclusive, `to` Infinity for the top level. */
export type LevelRange = { level: number; from: number; to: number }

/** The commits behind each colour level, for the legend. A level whose range is empty is left out. */
export function levelRanges(counts: number[]): LevelRange[] {
  const [low, mid, high] = bounds(counts)
  const ranges: LevelRange[] = [
    { level: 0, from: 0, to: 0 },
    { level: 1, from: 1, to: low },
    { level: 2, from: low + 1, to: mid },
    { level: 3, from: mid + 1, to: high },
    { level: 4, from: high + 1, to: Infinity },
  ]
  // With no commit at all, the upper levels have no day, whatever the bounds say.
  const any = counts.some((n) => n > 0)
  return ranges.filter((r) => r.from <= r.to && (r.level === 0 || any))
}

/** The last 53 weeks up to `today`, Monday first; the last week ends today. */
export function weeksOf(days: { date: string; count: number; hash: string }[], today = new Date()): Day[][] {
  const known = new Map(days.map((d) => [d.date, d]))
  const cuts = bounds(days.map((d) => d.count))
  const start = yearStart(today)
  const last = isoDay(today)
  const weeks: Day[][] = []
  for (let w = 0; w <= 52; w++) {
    const week: Day[] = []
    for (let d = 0; d < 7; d++) {
      // By calendar day, not by 24 hours: a day of a clock change is longer or shorter.
      const date = isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d))
      if (date > last) break
      const { count = 0, hash = '' } = known.get(date) ?? {}
      week.push({ date, count, level: levelOf(count, cuts), hash })
    }
    weeks.push(week)
  }
  return weeks
}

/** One month of the chart: `month` is YYYY-MM, `active` the days with a commit. */
export type Month = { month: string; commits: number; active: number }

/** The months the weeks reach, latest first: the commits of each and the days with any. */
export function monthsOf(weeks: Day[][]): Month[] {
  const months = new Map<string, Month>()
  for (const d of weeks.flat()) {
    const key = d.date.slice(0, 7)
    const m = months.get(key) ?? { month: key, commits: 0, active: 0 }
    m.commits += d.count
    if (d.count) m.active++
    months.set(key, m)
  }
  return [...months.values()].reverse()
}

/** The months as CSV, in the order given, under the `head` names; a cell with a comma, quote or line break is quoted. */
export function monthsCsv(months: Month[], head: string[]): string {
  const cell = (v: string | number) => {
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [head, ...months.map((m) => [m.month, m.commits, m.active])].map((row) => row.map(cell).join(',')).join('\n')
}

/** The weeks in which a new month starts (index and first day), leaving out one too close to the next. */
export function monthMarks(weeks: Day[][]): { week: number; date: string }[] {
  const marks: { week: number; date: string }[] = []
  let month = ''
  weeks.forEach((week, i) => {
    const now = week[0].date.slice(0, 7)
    if (now !== month) marks.push({ week: i, date: week[0].date })
    month = now
  })
  return marks.filter((m, i) => (marks[i + 1]?.week ?? Infinity) - m.week >= 3 && m.week <= weeks.length - 2)
}
