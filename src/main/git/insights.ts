import type { Insights } from '../../shared/ipc'
import { yearStart } from '../../shared/year'
import type { RepoCtx } from './context'
import { redact } from './runner'
import { records } from './shared'

// The overview of a repository: who changed what, and when, on the current branch.

/** Enough for a year of a busy project; `more` tells when it was not. */
const MAX_COMMITS = 50_000
const MAX_FILE_COMMITS = 3000
const FILE_DAYS = 90

/** The last answers, by working tree and commit; the day is part of the key because "the last year" moves. */
const cache = new Map<string, Promise<Insights>>()

export async function insights(ctx: RepoCtx): Promise<Insights> {
  if (!(await ctx.hasHead())) return { days: [], authors: [], files: [], total: 0, more: false }
  const head = (await ctx.git(['rev-parse', 'HEAD'])).trim()
  const key = [ctx.cwd, head, new Date().toDateString()].join('\0')
  let answer = cache.get(key)
  if (!answer) {
    answer = read(ctx)
    cache.set(key, answer)
    // A cancelled or failed read must not be the answer from then on.
    answer.catch(() => cache.delete(key))
    if (cache.size > 20) cache.delete(cache.keys().next().value!)
  }
  try {
    return await answer
  } catch (e) {
    // The read was started, and may have been cancelled, by another caller.
    if (ctx.signal.aborted || cache.get(key) === answer) throw e
    return read(ctx)
  }
}

/** Who made the latest commits, each address once; the user's own is left out, as nobody is their own co-author. */
export async function recentAuthors(ctx: RepoCtx): Promise<{ name: string; email: string }[]> {
  if (!(await ctx.hasHead())) return []
  const [log, own] = await Promise.all([
    ctx.git(['log', '-z', '--max-count=1000', '--format=%aN%x1f%aE', 'HEAD', '--']),
    ctx.git(['config', '--get', 'user.email'], { allowOne: true }),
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

async function read(ctx: RepoCtx): Promise<Insights> {
  const [log, names] = await Promise.all([
    ctx.git([
      'log',
      '-z',
      `--max-count=${MAX_COMMITS + 1}`,
      // From the first day the chart shows, or its oldest cells would claim there was nothing.
      `--since=@${Math.floor(yearStart(new Date()).getTime() / 1000)} +0000`,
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
  // Newest first, so the first commit seen of a day or an author is the latest one.
  for (const [hash, date, time, name] of commits) {
    const day = days.get(date)
    if (day) day.count++
    else days.set(date, { date, count: 1, hash })
    const author = authors.get(name)
    if (author) author.count++
    else authors.set(name, { name, count: 1, last: time })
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
