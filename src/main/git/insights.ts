import type { Beat, Insights } from '../../shared/ipc'
import { isoDay, RECENT_DAYS, yearStart } from '../../shared/year'
import type { RepoCtx } from './context'
import { redact } from './runner'
import { branchName, lines, records } from './shared'

// The overview of a repository: who changed what, and when, on the current branch.

/** Enough for a year of a busy project; `more` tells when it was not. */
const MAX_COMMITS = 50_000
const MAX_FILE_COMMITS = 3000
const FILE_DAYS = 90

/** The last answers, by what they were read from. */
const cache = new Map<string, Promise<unknown>>()

/** `read`, shared by those who ask with the same `parts`; the day joins them, as what counts as late moves. */
async function remembered<T>(ctx: RepoCtx, parts: string[], read: () => Promise<T>): Promise<T> {
  const key = [ctx.cwd, ...parts, new Date().toDateString()].join('\0')
  let answer = cache.get(key) as Promise<T> | undefined
  if (!answer) {
    answer = read()
    cache.set(key, answer)
    // A cancelled or failed read must not be the answer from then on.
    answer.catch(() => cache.delete(key))
    if (cache.size > 40) cache.delete(cache.keys().next().value!)
  }
  try {
    return await answer
  } catch (e) {
    // The read was started, and may have been cancelled, by another caller.
    if (ctx.signal.aborted || cache.get(key) === answer) throw e
    return read()
  }
}

export async function insights(ctx: RepoCtx): Promise<Insights> {
  if (!(await ctx.hasHead())) return { days: [], authors: [], files: [], total: 0, more: false }
  const head = (await ctx.git(['rev-parse', 'HEAD'])).trim()
  return remembered(ctx, ['insights', head], () => read(ctx))
}

/**
 * Who made the latest commits, each address once. The user's own is left out unless `self`, as nobody is their own
 * co-author.
 */
export async function recentAuthors(ctx: RepoCtx, self?: boolean): Promise<{ name: string; email: string }[]> {
  if (!(await ctx.hasHead())) return []
  const [log, own] = await Promise.all([
    ctx.git(['log', '-z', '--max-count=1000', '--format=%aN%x1f%aE', ...(self ? ['--branches', '--remotes'] : []), 'HEAD', '--']),
    self ? '' : ctx.git(['config', '--get', 'user.email'], { allowOne: true }),
  ])
  const seen = new Set([own.trim().toLowerCase()])
  const people: { name: string; email: string }[] = []
  for (const record of records(log)) {
    const [name, email = ''] = record.split('\x1f')
    const key = email.toLowerCase()
    // The trailer is `Name <address>`, so an address that would break it is of no use.
    if (!name || !/^[^\s<>]+@[^\s<>]+$/.test(email) || seen.has(key)) continue
    seen.add(key)
    people.push({ name: redact(name), email })
    if (people.length === 30) break
  }
  return people
}

/** How many of `log`'s commits (hash and parents, the late ones of every branch) each ref of `tips` reaches. */
function perBranch(tips: string, log: string): Beat[] {
  const parents = new Map(
    records(log).map((r) => {
      const [hash, above = ''] = r.split('\x1f')
      return [hash, above.split(' ')]
    }),
  )
  // A branch and the one it tracks often stand on the same commit: counted once.
  const counted = new Map<string, number>()
  const reached = (tip: string) => {
    let count = counted.get(tip)
    if (count !== undefined) return count
    const seen = new Set<string>()
    const next = [tip]
    while (next.length) {
      const hash = next.pop()!
      const above = parents.get(hash)
      if (!above || seen.has(hash)) continue
      seen.add(hash)
      next.push(...above)
    }
    counted.set(tip, (count = seen.size))
    return count
  }
  return lines(tips).flatMap((line) => {
    const [tip, ref, symbolic] = line.split('\0')
    // origin/HEAD only points at another branch.
    if (symbolic) return []
    return { name: branchName(ref), remote: ref.startsWith('refs/remotes/'), recent: reached(tip) }
  })
}

/** The first day that counts as "lately". */
function latelyFrom(): Date {
  const today = new Date()
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() - (RECENT_DAYS - 1))
}

const since = (day: Date) => `--since=@${Math.floor(day.getTime() / 1000)} +0000`

/** How many late commits each local and remote branch reaches. */
export async function beats(ctx: RepoCtx): Promise<Beat[]> {
  const tips = await ctx.git(['for-each-ref', '--format=%(objectname)%00%(refname)%00%(symref)', 'refs/heads', 'refs/remotes'])
  // Without a single ref, the log below would fall back to a HEAD that has no commit.
  if (!tips) return []
  // The overview and the sidebar ask alike.
  return remembered(ctx, ['beats', tips], async () => {
    // One read for all branches, counted apart in memory.
    const log = await ctx.git(['log', '-z', `--max-count=${MAX_COMMITS}`, since(latelyFrom()), '--format=%H%x1f%P', '--branches', '--remotes', '--'])
    return perBranch(tips, log)
  })
}

async function read(ctx: RepoCtx): Promise<Insights> {
  const [log, names] = await Promise.all([
    ctx.git([
      'log',
      '-z',
      `--max-count=${MAX_COMMITS + 1}`,
      // From the first day the chart shows, or its oldest cells would claim there was nothing.
      since(yearStart(new Date())),
      // Days as the user's clock shows them.
      '--date=format-local:%Y-%m-%d',
      '--format=%H%x1f%cd%x1f%cI%x1f%aN',
      'HEAD',
      '--',
    ]),
    ctx.git([
      'log',
      '-z',
      `--max-count=${MAX_FILE_COMMITS}`,
      `--since=${FILE_DAYS}.days.ago`,
      '--no-merges',
      '--no-renames',
      '--name-only',
      '--format=',
      'HEAD',
      '--',
    ]),
  ])
  const all = log.split('\0').filter(Boolean)
  const commits = all.slice(0, MAX_COMMITS).map((r) => r.split('\x1f'))
  const days = new Map<string, Insights['days'][number]>()
  const authors = new Map<string, Insights['authors'][number]>()
  const lately = isoDay(latelyFrom())
  // Newest first, so the first commit seen of a day or an author is the latest one.
  for (const [hash, date, time, name] of commits) {
    const day = days.get(date)
    if (day) day.count++
    else days.set(date, { date, count: 1, hash })
    let author = authors.get(name)
    if (author) author.count++
    else authors.set(name, (author = { name, count: 1, recent: 0, last: time }))
    if (date >= lately) author.recent++
  }
  const files = new Map<string, number>()
  for (const path of names.split('\0')) if (path) files.set(path, (files.get(path) ?? 0) + 1)
  const often = [...files].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 100)
  // Files deleted since are of no use in the list.
  const present = often.length
    ? new Set(records(await ctx.git(['ls-tree', '-z', '--name-only', '--full-tree', 'HEAD', '--', ...often.map(([path]) => path)])))
    : new Set<string>()
  return {
    days: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
    authors: [...authors.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 100)
      .map((a) => ({ ...a, name: redact(a.name) })),
    files: often
      .filter(([path]) => present.has(path))
      .slice(0, 30)
      .map(([path, count]) => ({ path, count })),
    total: commits.length,
    more: all.length > MAX_COMMITS,
  }
}
