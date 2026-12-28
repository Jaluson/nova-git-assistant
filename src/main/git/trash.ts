import { chmod, lstat, readFile, readlink, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { Commit, TrashEntry } from '../../shared/ipc'
import type { RepoCtx } from './context'
import { fileIn, replaceFile, withTemp } from './files'
import { dropRecords, pruneRecords, readRecords, saveRecord } from './records'
import { COMMIT_FORMAT, checkPath, each, lines, parseCommits, records } from './shared'
import { redact } from './runner'

// Discarded changes, kept under refs/nova/trash/ so that they can be brought back, and commits no branch has any more.
// A record is a commit whose tree holds the discarded files exactly as they were on disk (no line ending or filter
// conversion), so restoring gives back the same bytes.

const NAMESPACE = 'refs/nova/trash'
/** Larger files are not kept: reading one back goes through memory. The main process says so before discarding. */
export const sizeLimits = { file: 24 * 1024 * 1024, total: 256 * 1024 * 1024 }

export type Stage = { mode: string; oid: string }
/** The unmerged index entries of one file. */
export type Stages = { base?: Stage; ours?: Stage; theirs?: Stage }
type Stored = {
  v: 1
  op: string
  time: number
  branch: string
  files: string[]
  /** The tree holds versions from the index, stored as Git stores files: restoring converts them for the working tree. */
  staged?: true
  /** For files that were in conflict: their index entries, and the operation they belong to. */
  conflict?: { head: string; operation: string; stages: Record<string, Stages> }
}

const LINK = '120000'
type Found = { path: string; mode: string }
/** The given files that exist, and those among them too big to keep. */
async function look(cwd: string, paths: string[]): Promise<{ keep: Found[]; tooBig: string[] }> {
  const keep: Found[] = []
  const tooBig: string[] = []
  let total = 0
  const found = await each([...new Set(paths)], async (path) => ({ path, info: await lstat(await fileIn(cwd, path)).catch(() => undefined) }))
  for (const { path, info } of found) {
    // A missing file has no content to lose; a folder here is a submodule, which keeps its own history.
    if (!info || !(info.isFile() || info.isSymbolicLink())) continue
    if (info.size > sizeLimits.file || total + info.size > sizeLimits.total) tooBig.push(path)
    else {
      total += info.size
      const executable = process.platform !== 'win32' && (info.mode & 0o111) !== 0
      keep.push({ path, mode: !info.isFile() ? LINK : executable ? '100755' : '100644' })
    }
  }
  return { keep, tooBig }
}
/** The files a snapshot would have to leave out. */
export const oversized = async (cwd: string, paths: string[]) => (await look(cwd, paths)).tooBig

/**
 * Keeps the working tree version of these files. Throws when it cannot, so that callers never discard something they
 * failed to keep. `lossy` accepts leaving out files that are too big; the user was told. Returns the record's id, or
 * '' when there was nothing to keep.
 */
export async function snapshot(
  ctx: RepoCtx,
  op: string,
  paths: string[],
  { lossy = false, stages }: { lossy?: boolean; stages?: Map<string, Stages> } = {},
): Promise<void> {
  const { keep, tooBig } = await look(ctx.cwd, paths)
  if (tooBig.length && !lossy) throw new Error('有文件过大，无法留下可恢复的副本，请重新操作并确认')
  if (!keep.length) return
  const files = keep.filter((f) => f.mode !== LINK)
  if (files.some((f) => /[\r\n]/.test(f.path))) throw new Error('文件名含有换行符，无法留下可恢复的副本')
  const oids = new Map<string, string>()
  const hashed = files.length
    ? lines(
        await ctx.git(['hash-object', '-w', '--no-filters', '--stdin-paths'], {
          input: files.map((f) => f.path + '\n').join(''),
        }),
      )
    : []
  if (hashed.length !== files.length) throw new Error('无法留下可恢复的副本，未做任何改动')
  files.forEach((f, i) => oids.set(f.path, hashed[i].trim()))
  for (const f of keep)
    if (f.mode === LINK)
      oids.set(f.path, (await ctx.git(['hash-object', '-w', '--stdin'], { input: await readlink(join(ctx.cwd, f.path)) })).trim())
  await store(ctx, op, keep.map((f) => ({ ...f, oid: oids.get(f.path)! })), { stages })
}

/**
 * Keeps the staged versions of these files where they differ from the files on disk. Their contents are in the
 * repository already, so this has no size limit.
 */
export async function snapshotStaged(ctx: RepoCtx, op: string, paths: string[]): Promise<void> {
  if (!paths.length) return
  const wanted = new Set(paths)
  const keep: (Stage & { path: string })[] = []
  // Pairs of ":<index mode> <disk mode> <index oid> <disk oid> <status>" and path.
  const raw = records(await ctx.git(['diff-files', '--raw', '--no-abbrev', '--no-renames', '-z']))
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [mode, , oid] = raw[i].slice(1).split(' ')
    // A submodule keeps its own history.
    if (wanted.has(raw[i + 1]) && mode !== '160000' && !/^0+$/.test(oid)) keep.push({ path: raw[i + 1], mode, oid })
  }
  if (keep.length) await store(ctx, op, keep, { staged: true })
}

/** Writes one record. */
async function store(
  ctx: RepoCtx,
  op: string,
  keep: (Stage & { path: string })[],
  { stages, staged }: { stages?: Map<string, Stages>; staged?: true },
): Promise<void> {
  const time = Date.now()
  const [tree, state, head, operation] = await Promise.all([
    withTemp(async (folder) => {
      const env = { GIT_INDEX_FILE: join(folder, 'index') }
      await ctx.git(['update-index', '-z', '--index-info'], {
        env,
        input: keep.map((f) => `${f.mode} ${f.oid}\t${f.path}\0`).join(''),
      })
      return (await ctx.git(['write-tree'], { env })).trim()
    }),
    ctx.git(['symbolic-ref', '--short', '-q', 'HEAD'], { allowOne: true }),
    ctx.git(['rev-parse', '--verify', '-q', 'HEAD'], { allowOne: true }),
    stages ? ctx.operation() : '',
  ])
  const stored: Stored = {
    v: 1,
    op,
    time,
    branch: state.trim() || head.trim().slice(0, 8),
    files: keep.map((f) => f.path),
    ...(staged && { staged }),
    ...(stages && {
      conflict: { head: head.trim(), operation, stages: Object.fromEntries(keep.flatMap((f) => (stages.get(f.path) ? [[f.path, stages.get(f.path)!]] : []))) },
    }),
  }
  await saveRecord(ctx, NAMESPACE, time, JSON.stringify(stored), tree, [])
  await pruneRecords(ctx, NAMESPACE, time).catch(() => undefined)
}

function parse(text: string): Stored | undefined {
  try {
    const s = JSON.parse(text.trim()) as Stored
    if (s.v !== 1 || typeof s.op !== 'string' || typeof s.time !== 'number' || !Array.isArray(s.files)) return undefined
    s.files.forEach(checkPath)
    return s
  } catch {
    return undefined
  }
}

export const trashLog = (ctx: RepoCtx): Promise<TrashEntry[]> =>
  readRecords(ctx, NAMESPACE, (id, text) => {
    const stored = parse(text)
    return stored && { id, op: stored.op, time: stored.time, branch: stored.branch, files: stored.files }
  })

async function read(ctx: RepoCtx, id: string): Promise<{ ref: string; stored: Stored }> {
  const ref = `${NAMESPACE}/${id}`
  const text = await ctx.git(['for-each-ref', '--format=%(contents)', ref])
  const stored = parse(text)
  if (!stored) throw new Error('找不到这份丢弃的更改，可能已被清理')
  return { ref, stored }
}

/** What restoring one file would change, as a diff from the file now to the kept version. */
export async function trashDiff(ctx: RepoCtx, id: string, path: string, options: string[]): Promise<string> {
  const { ref, stored } = await read(ctx, id)
  if (!stored.files.includes(path)) throw new Error('这份记录里没有该文件')
  // The kept bytes are unconverted, so line endings alone may differ from what Git reads from the working tree.
  return redact(await ctx.git(['diff', '-R', ...options, '--ignore-cr-at-eol', ref, '--', path]))
}

/** Puts kept files back. Newer changes in the same files are kept as a record of their own first. */
export async function trashRestore(ctx: RepoCtx, id: string, only?: string[]): Promise<string> {
  const { ref, stored } = await read(ctx, id)
  const files = only ?? stored.files
  if (files.some((f) => !stored.files.includes(f))) throw new Error('这份记录里没有该文件')
  const entries = new Map(
    records(await ctx.git(['ls-tree', '-r', '-z', ref])).map((r) => {
      const tab = r.indexOf('\t')
      const [mode, , oid] = r.slice(0, tab).split(' ')
      return [r.slice(tab + 1), { mode, oid }] as const
    }),
  )
  if (files.some((f) => !entries.has(f))) throw new Error('这份记录不完整，无法恢复')
  const contents = new Map(
    await each(
      files,
      async (file) => {
        const { oid } = entries.get(file)!
        const args = stored.staged ? ['cat-file', '--filters', `--path=${file}`, oid] : ['cat-file', 'blob', oid]
        return [file, Buffer.from(await ctx.git(args, { binary: true }), 'base64')] as const
      },
      6,
    ),
  )
  // A file that is neither changed nor ignored is as Git has it: nothing is lost by replacing it.
  const changed = new Set((await ctx.state()).changes.map((c) => c.path))
  const ignored = await ctx.git(['check-ignore', '-z', '--stdin'], {
    allowOne: true,
    input: files.map((f) => f + '\0').join(''),
    env: { GIT_LITERAL_PATHSPECS: '0' },
  })
  records(ignored).forEach((f) => changed.add(f))
  const newer: string[] = []
  for (const file of files) {
    const target = await fileIn(ctx.cwd, file)
    const info = await lstat(target).catch(() => undefined)
    if (info?.isDirectory()) throw new Error('同名的文件夹挡住了要恢复的文件')
    // Checked for every file before the first one is written, so a refusal leaves all of them as they were.
    if (info && !info.isFile() && !info.isSymbolicLink()) throw new Error('目标不是普通文件')
    if (!info || !changed.has(file)) continue
    if (!info.isFile() || info.size !== contents.get(file)!.length || !(await readFile(target)).equals(contents.get(file)!)) newer.push(file)
  }
  if ((await oversized(ctx.cwd, newer)).length) throw new Error('现在的文件过大，无法先留一份副本。请先把它移到别处，再恢复')
  if (newer.length) await snapshot(ctx, 'trashRestore', newer)
  for (const file of files) {
    const target = await fileIn(ctx.cwd, file, true)
    const { mode } = entries.get(file)!
    if (mode === LINK) {
      await rm(target, { force: true })
      await symlink(contents.get(file)!.toString('utf8'), target)
      continue
    }
    // A link in the file's place was copied above if it held a change; the file is written in its stead, not through it.
    if ((await lstat(target).catch(() => undefined))?.isSymbolicLink()) await rm(target)
    await replaceFile(target, contents.get(file)!)
    if (mode === '100755' && process.platform !== 'win32') await chmod(target, 0o755)
  }
  await restoreConflicts(ctx, stored, files)
  return ''
}

/** A file resolved by mistake goes back to being in conflict, as long as the same merge is still running. */
async function restoreConflicts(ctx: RepoCtx, stored: Stored, files: string[]) {
  const was = stored.conflict
  if (!was?.operation || was.operation !== (await ctx.operation())) return
  if ((await ctx.git(['rev-parse', '--verify', '-q', 'HEAD'], { allowOne: true })).trim() !== was.head) return
  const input: string[] = []
  for (const file of files) {
    const stages = was.stages[file]
    if (!stages) continue
    input.push(`0 ${'0'.repeat(was.head.length || 40)}\t${file}\0`)
    for (const [stage, side] of [stages.base, stages.ours, stages.theirs].entries())
      if (side && /^\d{6}$/.test(side.mode) && /^[0-9a-f]{40,64}$/.test(side.oid)) input.push(`${side.mode} ${side.oid} ${stage + 1}\t${file}\0`)
  }
  if (input.length) await ctx.git(['update-index', '-z', '--index-info'], { input: input.join('') })
}

export async function trashClear(ctx: RepoCtx): Promise<string> {
  await dropRecords(ctx, NAMESPACE)
  return ''
}

/** Commits the reflogs still know but no branch, tag, remote branch or stash contains, newest first (at most 200). */
export async function lostCommits(ctx: RepoCtx): Promise<Commit[]> {
  const stashes = lines(await ctx.git(['stash', 'list', '--format=%H']))
  const head = (await ctx.hasHead()) ? ['HEAD'] : []
  const out = await ctx.git([
    'log',
    '-z',
    '--decorate=short',
    '--date-order',
    COMMIT_FORMAT,
    '-200',
    '--reflog',
    '--not',
    '--branches',
    '--tags',
    '--remotes',
    ...head,
    ...stashes,
    '--',
  ])
  return parseCommits(records(out).map(redact))
}
