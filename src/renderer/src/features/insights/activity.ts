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

/** A year of commits in four numbers, none of which the line above them already says. */
export type Figures = {
  /** Commits of the last 30 days, and of the 30 before those. */
  recent: number
  before: number
  /** Days with a commit. */
  active: number
  /** The most days in a row, each with a commit. */
  streak: number
  /** The busiest day; absent without a commit. */
  peak: { date: string; count: number } | undefined
}

export function figuresOf(days: { date: string; count: number }[], today = new Date()): Figures {
  const ago = (n: number) => isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n))
  const [first, last, month, two] = [isoDay(yearStart(today)), isoDay(today), ago(29), ago(59)]
  const kept = days.filter((d) => d.count > 0 && d.date >= first && d.date <= last).sort((a, b) => (a.date < b.date ? -1 : 1))
  const figures: Figures = { recent: 0, before: 0, active: kept.length, streak: 0, peak: undefined }
  let run = 0
  let next = ''
  for (const { date, count } of kept) {
    if (date >= month) figures.recent += count
    else if (date >= two) figures.before += count
    run = date === next ? run + 1 : 1
    figures.streak = Math.max(figures.streak, run)
    // Of equals, the latest.
    if (count >= (figures.peak?.count ?? 0)) figures.peak = { date, count }
    const [y, m, d] = date.split('-').map(Number)
    next = isoDay(new Date(y!, m! - 1, d! + 1))
  }
  return figures
}

/** Upper bounds of levels 1 to 3: the quartiles of the days with commits, so one huge day does not flatten the rest. */
export function bounds(counts: number[]): [number, number, number] {
  const sorted = counts.filter((n) => n > 0).sort((a, b) => a - b)
  // A few days cannot be ranked: they all take the top colour, or a lone commit would be all but unseen.
  if (sorted.length < 4) return [0, 0, 0]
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
