import { yearStart } from '../../shared/year'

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

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Upper bounds of levels 1 to 3: the quartiles of the days with commits, so one huge day does not flatten the rest. */
export function bounds(counts: number[]): [number, number, number] {
  const sorted = counts.filter((n) => n > 0).sort((a, b) => a - b)
  const at = (part: number) => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0
  return [at(0.25), at(0.5), at(0.75)]
}

/** The last 53 weeks up to `today`, Monday first; the last week ends today. */
export function weeksOf(days: { date: string; count: number; hash: string }[], today = new Date()): Day[][] {
  const known = new Map(days.map((d) => [d.date, d]))
  const [low, mid, high] = bounds(days.map((d) => d.count))
  const level = (n: number) => (!n ? 0 : n <= low ? 1 : n <= mid ? 2 : n <= high ? 3 : 4)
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
      week.push({ date, count, level: level(count), hash })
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
