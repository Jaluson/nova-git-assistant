import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { bounds, isoDay, levelOf, levelRanges, monthMarks, monthsCsv, monthsOf, weeksOf } from '@/features/insights/activity'
import { tempRepo } from './repo'

describe('activity chart', () => {
  const today = new Date(2026, 11, 22) // a Tuesday
  test('53 weeks from Monday, the last one ending today', () => {
    const weeks = weeksOf([{ date: '2026-12-22', count: 3, hash: 'h' }], today)
    expect(weeks).toHaveLength(53)
    expect(weeks[52].map((d) => d.date)).toEqual(['2026-12-21', '2026-12-22'])
    expect(weeks[52][1]).toEqual({ date: '2026-12-22', count: 3, level: 1, hash: 'h' })
    expect(weeks.slice(0, 52).every((w) => w.length === 7)).toBe(true)
    expect(new Set(weeks.flat().map((d) => d.date)).size).toBe(52 * 7 + 2)
  })
  test('levels follow the quartiles, so one huge day leaves the others apart', () => {
    expect(bounds([1, 2, 3, 400, 0])).toEqual([1, 2, 3])
    expect(bounds([])).toEqual([0, 0, 0])
    const levels = weeksOf(
      [1, 2, 3, 400].map((count, i) => ({ date: `2026-12-1${i + 4}`, count, hash: 'x' })),
      today,
    ).at(-2)!.map((d) => d.level)
    expect(levels).toEqual([1, 2, 3, 4, 0, 0, 0])
  })
  test('month labels keep their distance', () => {
    const marks = monthMarks(weeksOf([], today))
    expect(marks.length).toBeGreaterThan(10)
    for (let i = 1; i < marks.length; i++) expect(marks[i].week - marks[i - 1].week).toBeGreaterThanOrEqual(3)
  })
  test('the legend gives the commits of each level and leaves out empty ranges', () => {
    expect(levelRanges([1, 2, 3, 400])).toEqual([
      { level: 0, from: 0, to: 0 },
      { level: 1, from: 1, to: 1 },
      { level: 2, from: 2, to: 2 },
      { level: 3, from: 3, to: 3 },
      { level: 4, from: 4, to: Infinity },
    ])
    // Equal quartiles leave the two middle levels with nothing in them.
    expect(levelRanges([5, 5, 5, 5]).map((r) => r.level)).toEqual([0, 1, 4])
    expect(levelRanges([])).toEqual([{ level: 0, from: 0, to: 0 }])
    // Every count falls in the range of the level it is drawn with.
    const counts = [1, 2, 2, 7, 9, 30]
    const ranges = levelRanges(counts)
    for (const n of [0, ...counts]) {
      expect(ranges.find((r) => n >= r.from && n <= r.to)?.level).toBe(levelOf(n, bounds(counts)))
    }
  })
  test('a month sums its commits and counts its active days, latest first', () => {
    const months = monthsOf(
      weeksOf(
        [
          { date: '2026-11-30', count: 2, hash: 'a' },
          { date: '2026-12-01', count: 1, hash: 'b' },
          { date: '2026-12-22', count: 3, hash: 'c' },
        ],
        today,
      ),
    )
    expect(months).toHaveLength(13)
    expect(months[0]).toEqual({ month: '2026-12', commits: 4, active: 2 })
    expect(months[1]).toEqual({ month: '2026-11', commits: 2, active: 1 })
    expect(months.at(-1)).toEqual({ month: '2025-12', commits: 0, active: 0 })
  })
  test('the months copy as CSV with quoted cells where needed', () => {
    const months = [
      { month: '2026-12', commits: 4, active: 2 },
      { month: '2026-11', commits: 2, active: 1 },
    ]
    expect(monthsCsv(months, ['月份', '提交数', '活跃天数'])).toBe('月份,提交数,活跃天数\n2026-12,4,2\n2026-11,2,1')
    expect(monthsCsv([], ['a,b', 'say "hi"'])).toBe('"a,b","say ""hi"""')
  })
})

describe('insights of a repository', () => {
  let t: ReturnType<typeof tempRepo>
  beforeEach(() => void (t = tempRepo('nova-insights-')))
  afterEach(() => t.done())
  const at = (daysAgo: number, author: string, message: string, files: Record<string, string>) => {
    const date = new Date(Date.now() - daysAgo * 86_400_000)
    date.setHours(12, 0, 0, 0)
    vi.stubEnv('GIT_AUTHOR_DATE', date.toISOString())
    vi.stubEnv('GIT_COMMITTER_DATE', date.toISOString())
    vi.stubEnv('GIT_AUTHOR_NAME', author)
    const hash = t.commit(message, files)
    for (const key of ['GIT_AUTHOR_DATE', 'GIT_COMMITTER_DATE', 'GIT_AUTHOR_NAME']) vi.stubEnv(key, undefined)
    return { hash, date: isoDay(date) }
  }
  test('an empty repository has nothing', async () => {
    expect(await t.run({ op: 'insights' })).toEqual({ days: [], authors: [], files: [], total: 0, more: false })
    expect(await t.run({ op: 'beats' })).toEqual([])
  })
  test('counts days, people and files within their windows', async () => {
    at(400, 'Old', 'too old', { 'old.txt': '1' })
    at(200, 'Ann', 'last summer', { 'summer.txt': '1' })
    at(5, 'Ann', 'one', { 'dir/ü a.txt': '1', 'gone.txt': '1' })
    const two = at(5, 'Bo', 'two', { 'dir/ü a.txt': '2' })
    t.cli('rm', '-q', 'gone.txt')
    const three = at(3, 'Ann', 'three', {})
    const got = await t.run({ op: 'insights' })
    expect(got.total).toBe(4)
    expect(got.days.slice(1)).toEqual([
      { date: two.date, count: 2, hash: two.hash },
      { date: three.date, count: 1, hash: three.hash },
    ])
    expect(got.authors.map((a) => [a.name, a.count])).toEqual([['Ann', 3], ['Bo', 1]])
    // Lately leaves out last summer.
    expect(got.authors.map((a) => a.recent)).toEqual([2, 1])
    // Every branch counts what it reaches, a remote one too.
    t.cli('branch', 'old', 'HEAD~3')
    t.cli('update-ref', 'refs/remotes/origin/main', 'HEAD~1')
    const beats = await t.run({ op: 'beats' })
    expect(beats.map((b) => [b.name, b.remote, b.recent]).sort()).toEqual([
      ['main', false, 3],
      ['old', false, 0],
      ['origin/main', true, 2],
    ])
    // Deleted files and older changes are left out.
    expect(got.files).toEqual([{ path: 'dir/ü a.txt', count: 2 }])
    // A new commit is a new answer.
    at(0, 'Bo', 'four', { 'x.txt': '1' })
    expect((await t.run({ op: 'insights' })).total).toBe(5)
  })
  test('people to pick a co-author from: latest first, each address once, without oneself', async () => {
    expect(await t.run({ op: 'authors' })).toEqual([])
    const by = (name: string, email: string) => {
      t.commit(name, { 'a.txt': name + email })
      t.cli('commit', '-q', '--amend', '--no-edit', '--author', `${name} <${email}>`)
    }
    by('Ann', 'ann@example.invalid')
    by('Bo', 'bo@example.invalid')
    by('Ann B', 'ANN@example.invalid')
    by('Nobody', 'no address')
    by('Me elsewhere', 'T@example.invalid')
    expect(await t.run({ op: 'authors' })).toEqual([
      { name: 'Ann B', email: 'ANN@example.invalid' },
      { name: 'Bo', email: 'bo@example.invalid' },
    ])
  })
})
