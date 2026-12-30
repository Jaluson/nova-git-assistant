// Read-only queries for the history: contains, file and line history, blame, commit ranges, range-diff.
import type {
  Blame,
  BlameCommit,
  BlameGroup,
  Command,
  CompareRange,
  Contains,
  FileCommit,
  LineHistoryEntry,
} from '../../shared/ipc'
import type { RepoCtx } from './context'
import { redact } from './runner'
import { COMMIT_FORMAT, checkName, checkPath, parseCommits, parseDetailFiles } from './shared'

type Of<K extends Command['op']> = Extract<Command, { op: K }>

const DIFF = ['--no-ext-diff', '--no-textconv', '--no-color']
const CONTAINS_LIMIT = 200
const FILE_PAGE = 50
const LINE_LIMIT = 100
const RANGE_LIMIT = 300
const SIGNATURE_TIMEOUT = 5000
export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Every local and remote branch, as revision arguments; `hidden` ones are left out with --exclude. Git clears the
 * exclusions after each --branches/--remotes and wants the names without their refs/heads/ or refs/remotes/ prefix,
 * so each group gets its own.
 */
export function branchRefs(hidden: string[]): string[] {
  hidden.forEach(checkName)
  const excluded = hidden.map((n) => `--exclude=${n}`)
  return [...excluded, '--branches', ...excluded, '--remotes']
}
/**
 * Which refs `history` walks before its other arguments: every branch, remote branch and tag unless only HEAD
 * (`current`) or chosen branches (`chosen`) are wanted.
 */
export function historyRefs(c: Of<'history'>, chosen: boolean): string[] {
  if (c.current || chosen) return []
  return [...branchRefs(c.hidden ?? []), '--tags']
}
/** `git log` arguments for the `history` command's query, author, scope, regex, case and first-parent fields. */
export function historyArgs(c: Of<'history'>): string[] {
  const args: string[] = []
  if (c.firstParent) args.push('--first-parent')
  const scope = c.scope ?? 'message'
  const query = c.query
  if (!query && !c.author) return args
  // -i covers --grep, --author and (Git 2.x) the -S and -G pickaxe alike.
  if (!c.caseSensitive) args.push('-i')
  if (scope === 'code') {
    if (query) args.push(c.regex ? `-G${query}` : `-S${query}`)
    if (c.author) args.push('--fixed-strings', `--author=${c.author}`)
    return args
  }
  const regex = !!c.regex
  const both = scope === 'author' && !!query && !!c.author
  // Two --author patterns would match either one, so a query and an author filter on the same field share one pattern.
  args.push(regex || both ? '--extended-regexp' : '--fixed-strings')
  if (scope === 'message' && query) args.push(`--grep=${query}`)
  if (both) {
    const q = regex ? query : escapeRegex(query)
    const a = escapeRegex(c.author!)
    args.push(`--author=(${q}.*${a}|${a}.*${q})`)
  } else if (scope === 'author' && query) args.push(`--author=${query}`)
  // The author filter stays literal even when the search text is a pattern.
  else if (c.author) args.push(`--author=${regex ? escapeRegex(c.author) : c.author}`)
  return args
}

export async function contains(ctx: RepoCtx, c: Of<'contains'>): Promise<Contains> {
  const out = await ctx.git([
    'for-each-ref',
    '--format=%(refname)',
    `--contains=${c.hash}`,
    'refs/heads',
    'refs/remotes',
    'refs/tags',
  ])
  const result: Contains = { branches: [], remotes: [], tags: [], more: false }
  const place = (list: string[], name: string) => {
    if (list.length < CONTAINS_LIMIT) list.push(name)
    else result.more = true
  }
  for (const ref of out.split('\n')) {
    if (ref.startsWith('refs/heads/')) place(result.branches, ref.slice(11))
    else if (ref.startsWith('refs/remotes/')) {
      // origin/HEAD is a pointer to another branch, not a branch of its own.
      if (!/\/HEAD$/.test(ref)) place(result.remotes, ref.slice(13))
    } else if (ref.startsWith('refs/tags/')) place(result.tags, ref.slice(10))
  }
  return result
}

/** Splits `--format=%x01%H` log output (with -z diff records) into per-commit diff records, keyed by hash. */
function segments(out: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of out.split('\x01')) {
    const nul = part.indexOf('\0')
    if (nul < 0) continue
    // The format ends with a NUL, then a newline before the diff records.
    map.set(part.slice(0, nul), part.slice(nul + 1).replace(/^\n/, ''))
  }
  return map
}

/** Where a file's history starts: HEAD, or `hash` when HEAD does not lead to it (a commit of another branch). */
async function historyStart(ctx: RepoCtx, hash?: string): Promise<string | undefined> {
  if (!(await ctx.hasHead())) return hash
  if (!hash) return 'HEAD'
  const base = (await ctx.git(['merge-base', hash, 'HEAD'], { allowOne: true })).trim()
  return base === hash ? 'HEAD' : hash
}

export async function fileHistory(ctx: RepoCtx, c: Of<'fileHistory'>): Promise<FileCommit[]> {
  checkPath(c.path)
  const start = await historyStart(ctx, c.hash)
  if (!start) return []
  // With --follow, --skip counts every commit walked, not only those that changed the file: the pages before are read
  // again and cut off below.
  const range = c.follow ? [`-${c.skip + FILE_PAGE}`, '--follow'] : [`-${FILE_PAGE}`, `--skip=${c.skip}`]
  const page = ['--topo-order', ...range, start, '--', c.path]
  const [list, nameStatus, numstat] = await Promise.all([
    ctx.git(['log', '-z', '--decorate=short', COMMIT_FORMAT, ...page]),
    ctx.git(['log', '-z', '--format=%x01%H', '--name-status', ...page]),
    ctx.git(['log', '-z', '--format=%x01%H', '--numstat', ...page]),
  ])
  const names = segments(nameStatus)
  const stats = segments(numstat)
  const commits = parseCommits(list.split('\0').slice(0, -1).map(redact)).slice(c.follow ? c.skip : 0)
  return commits.map((commit) => {
    // Merges show no diff of their own, so they have no entry; they count as a plain change.
    const file = parseDetailFiles(names.get(commit.hash) ?? '', stats.get(commit.hash) ?? '')[0]
    return {
      ...commit,
      path: file?.path ?? c.path,
      ...(file?.oldPath !== undefined && { oldPath: file.oldPath }),
      status: file?.status ?? 'M',
      added: file?.added ?? 0,
      removed: file?.removed ?? 0,
    }
  })
}

/**
 * Where lines `from`–`to` of the working tree file are in HEAD, by the `git diff -U0 HEAD` of the file: from the first to
 * the last of them that is unchanged. Undefined when all of them are uncommitted.
 */
export function committedLines(diff: string, from: number, to: number): { from: number; to: number } | undefined {
  let first: number | undefined
  let last = 0
  // The unchanged lines from `next` on are `shift` lines further down in HEAD.
  let next = 1
  let shift = 0
  const unchangedUpTo = (end: number) => {
    const a = Math.max(from, next)
    const b = Math.min(to, end)
    if (a > b) return
    first ??= a + shift
    last = b + shift
  }
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const oldCount = Number(m[2] ?? 1)
    const newCount = Number(m[4] ?? 1)
    // A side without lines gives the line before the change instead of its first line.
    const oldStart = Number(m[1]) + (oldCount ? 0 : 1)
    const newStart = Number(m[3]) + (newCount ? 0 : 1)
    unchangedUpTo(newStart - 1)
    next = newStart + newCount
    shift = oldStart + oldCount - next
  }
  unchangedUpTo(Infinity)
  return first === undefined ? undefined : { from: first, to: last }
}

export async function lineHistory(ctx: RepoCtx, c: Of<'lineHistory'>): Promise<LineHistoryEntry[]> {
  checkPath(c.path)
  let from = Math.min(c.from, c.to)
  let to = Math.max(c.from, c.to)
  if (!c.hash) {
    // The lines are those of the working tree file, but the history is read from HEAD.
    if (!(await ctx.hasHead())) return []
    const diff = await ctx.git(['diff', ...DIFF, '-U0', '--inter-hunk-context=0', 'HEAD', '--', c.path])
    const committed = committedLines(diff, from, to)
    if (!committed) return []
    ;({ from, to } = committed)
  }
  const out = await ctx.git([
    'log',
    `-${LINE_LIMIT}`,
    ...DIFF,
    `--format=%x01${COMMIT_FORMAT.slice('--format='.length)}%x02`,
    `-L${from},${to}:${c.path}`,
    c.hash ?? 'HEAD',
    '--',
  ])
  const entries: LineHistoryEntry[] = []
  for (const part of out.split('\x01')) {
    const end = part.indexOf('\x02')
    if (end < 0) continue
    const [commit] = parseCommits(part.slice(0, end).split('\0').map(redact))
    if (commit) entries.push({ commit, diff: redact(part.slice(end + 1).replace(/^\n+/, '').trimEnd()) })
  }
  return entries
}

/** ISO date from a blame header's epoch seconds and "+0800" style offset. */
function blameDate(time: number, zone: string): string {
  const sign = zone.startsWith('-') ? -1 : 1
  const minutes = sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3, 5)))
  const local = new Date((time + minutes * 60) * 1000).toISOString().slice(0, 19)
  const abs = Math.abs(minutes)
  return `${local}${sign < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/** Parses `git blame --porcelain` output; exported for tests. */
export function parseBlame(out: string): Blame {
  const lines: string[] = []
  const groups: BlameGroup[] = []
  const commits: Record<string, BlameCommit> = {}
  const times = new Map<string, { time: number; zone: string }>()
  // A commit's path is only repeated when it has more than one; otherwise the first one holds.
  const paths = new Map<string, string>()
  let hash = '',
    info: BlameCommit | undefined,
    group: BlameGroup | undefined
  for (const row of out.split('\n')) {
    if (row.startsWith('\t')) {
      lines.push(row.slice(1).replace(/\r$/, ''))
      continue
    }
    const header = /^([0-9a-f]{40,64}) (\d+) (\d+)(?: (\d+))?$/.exec(row)
    if (header) {
      hash = header[1]
      info = commits[hash] ??= {
        hash,
        author: '',
        date: '',
        summary: '',
        ...(/^0+$/.test(hash) && { uncommitted: true }),
      }
      // Only the first line of a Git blame entry carries the line count.
      if (header[4]) {
        group = { hash, start: Number(header[3]), count: Number(header[4]), origStart: Number(header[2]), origPath: paths.get(hash) ?? '' }
        groups.push(group)
      }
      continue
    }
    if (!info) continue
    const space = row.indexOf(' ')
    const key = space < 0 ? row : row.slice(0, space)
    const value = space < 0 ? '' : row.slice(space + 1)
    if (key === 'author') info.author = value
    else if (key === 'author-time') times.set(hash, { time: Number(value), zone: times.get(hash)?.zone ?? '+0000' })
    else if (key === 'author-tz') times.set(hash, { time: times.get(hash)?.time ?? 0, zone: value })
    else if (key === 'summary') info.summary = redact(value)
    else if (key === 'previous') {
      const cut = value.indexOf(' ')
      info.previous = { hash: value.slice(0, cut), path: value.slice(cut + 1) }
    } else if (key === 'filename') {
      paths.set(hash, value)
      if (group) group.origPath = value
    }
  }
  for (const [h, t] of times) commits[h].date = blameDate(t.time, t.zone)
  // Git splits a commit's lines whenever their origin is not adjacent; neighbours that are adjacent are one block.
  const merged: BlameGroup[] = []
  for (const g of groups) {
    const last = merged[merged.length - 1]
    if (
      last &&
      last.hash === g.hash &&
      last.origPath === g.origPath &&
      last.start + last.count === g.start &&
      last.origStart + last.count === g.origStart
    )
      last.count += g.count
    else merged.push({ ...g })
  }
  return { lines, groups: merged, commits }
}

export async function blame(ctx: RepoCtx, c: Of<'blame'>): Promise<Blame> {
  checkPath(c.path)
  const out = await ctx.git([
    'blame',
    '--porcelain',
    ...(c.moves ? ['-M', '-C'] : []),
    ...(c.ignore ?? []).flatMap((h) => ['--ignore-rev', h]),
    ...(c.hash ? [c.hash] : []),
    '--',
    c.path,
  ])
  return parseBlame(out)
}

export async function compareRange(ctx: RepoCtx, c: Of<'compareRange'>): Promise<CompareRange> {
  const side = c.to === 'work' ? [c.from] : [c.from, c.to]
  const [nameStatus, numstat, log] = await Promise.all([
    ctx.git(['diff', ...DIFF, '-M', '--name-status', '-z', ...side, '--']),
    ctx.git(['diff', ...DIFF, '-M', '--numstat', '-z', ...side, '--']),
    c.to === 'work'
      ? Promise.resolve('')
      : ctx.git(['log', '-z', '--topo-order', '--decorate=short', COMMIT_FORMAT, `-${RANGE_LIMIT + 1}`, `${c.from}..${c.to}`, '--']),
  ])
  const commits = parseCommits(log.split('\0').slice(0, -1).map(redact))
  return {
    files: parseDetailFiles(nameStatus, numstat),
    commits: commits.slice(0, RANGE_LIMIT),
    more: commits.length > RANGE_LIMIT,
  }
}

export async function rangeFileDiff(ctx: RepoCtx, c: Of<'rangeFileDiff'>): Promise<string> {
  checkPath(c.path)
  if (c.oldPath) checkPath(c.oldPath)
  const out = await ctx.git([
    'diff',
    ...DIFF,
    '-M',
    ...(c.context !== undefined ? [`-U${c.context}`] : []),
    ...(c.ignoreSpace ? ['--ignore-all-space'] : []),
    c.from,
    ...(c.to === 'work' ? [] : [c.to]),
    '--',
    ...(c.oldPath && c.oldPath !== c.path ? [c.oldPath] : []),
    c.path,
  ])
  if (out.length > 2000000 || out.split('\n', 10002).length > 10000)
    throw new Error('差异超过 2 百万字符或 10000 行，请在本地编辑器查看')
  return redact(out)
}

export async function rangeDiff(ctx: RepoCtx, c: Of<'rangeDiff'>): Promise<string> {
  return redact(await ctx.git(['range-diff', '--no-color', `${c.base}..${c.before}`, `${c.base}..${c.after}`]))
}

/** `%G?` and `%GS` of one commit, for `detail`. */
export async function signature(
  ctx: RepoCtx,
  hash: string,
): Promise<{ state: 'good' | 'bad' | 'unknown' | 'none'; signer: string }> {
  // Only a commit with a signature header needs the signing program; asking for the others would start it for nothing.
  const raw = await ctx.git(['cat-file', 'commit', hash])
  const header = raw.slice(0, raw.indexOf('\n\n') < 0 ? undefined : raw.indexOf('\n\n'))
  if (!/^gpgsig/m.test(header)) return { state: 'none', signer: '' }
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve('E\0'), SIGNATURE_TIMEOUT)
  })
  const out = await Promise.race([ctx.git(['log', '-1', '--format=%G?%x00%GS', hash, '--']), timeout]).finally(() =>
    clearTimeout(timer),
  )
  const [code, signer = ''] = out.trimEnd().split('\0')
  const state = code === 'G' ? 'good' : code === 'B' ? 'bad' : code === 'N' || !code ? 'none' : 'unknown'
  return { state, signer: redact(signer.trim()) }
}

/** Writes the commit-graph file (with changed-path filters) when the speedups are switched on. */
export async function writeCommitGraph(ctx: RepoCtx): Promise<void> {
  await ctx.git(['commit-graph', 'write', '--reachable', '--changed-paths'])
}
