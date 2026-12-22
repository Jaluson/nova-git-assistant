import type { RepoCtx } from './context'
import { lines } from './shared'

// The app's own records, one commit per ref under refs/nova/…: the operation log and the discarded changes. Git never
// pushes these refs, and they keep what they point at from being collected as garbage.

/** How many records of each kind to keep and for how many days; set by the main process from the preferences. */
export const limits = { keep: 50, days: 30 }

// Ids are ms * 100 + a sequence number, so two records in one millisecond still sort by number.
const SEQUENCE = 100
// Command lines stay far below the Windows limit (32k) with this many -p arguments.
const MAX_PARENTS = 500

/** A record id: the ref's last part. */
export const isId = (id: string) => /^\d{1,20}$/.test(id)

/** Stores a record. */
export async function saveRecord(
  ctx: RepoCtx,
  namespace: string,
  time: number,
  message: string,
  tree: string,
  parents: string[],
): Promise<void> {
  const args = [
    // An internal identity: the user may have none, and signing a bookkeeping commit would only prompt.
    '-c',
    'user.name=Nova Git',
    '-c',
    'user.email=nova@localhost',
    '-c',
    'commit.gpgsign=false',
    'commit-tree',
    tree,
    ...[...new Set(parents)].slice(0, MAX_PARENTS).flatMap((p) => ['-p', p]),
    '-F',
    '-',
  ]
  const commit = (await ctx.git(args, { input: message })).trim()
  const base = Math.floor(time) * SEQUENCE
  for (let i = 0; ; i++) {
    const ref = `${namespace}/${base + i}`
    try {
      // An empty old value means the ref must not exist yet.
      await ctx.git(['update-ref', ref, commit, ''])
      return
    } catch (e) {
      // Only a taken id is worth another try; anything else would fail the same way 99 more times.
      const taken = (await ctx.git(['rev-parse', '--verify', '-q', ref], { allowOne: true })).trim()
      if (!taken || i === SEQUENCE - 1) throw e
    }
  }
}

/** Every record `parse` accepts, newest first. */
export async function readRecords<T>(ctx: RepoCtx, namespace: string, parse: (id: string, text: string) => T | undefined): Promise<T[]> {
  const out = await ctx.git(['for-each-ref', '--format=%(refname)%00%(contents)', namespace])
  const found: { id: number; record: T }[] = []
  for (const line of lines(out)) {
    const at = line.indexOf('\0')
    const id = line.slice(namespace.length + 1, at)
    const record = parse(id, line.slice(at + 1))
    if (record) found.push({ id: Number(id), record })
  }
  return found.sort((a, b) => b.id - a.id).map((f) => f.record)
}
const recordRefs = async (ctx: RepoCtx, namespace: string) => lines(await ctx.git(['for-each-ref', '--format=%(refname)', namespace]))
/** Deletes the refs in one transaction. */
async function deleteRefs(ctx: RepoCtx, refs: string[]) {
  if (refs.length) await ctx.git(['update-ref', '--stdin'], { input: refs.map((r) => `delete ${r}\n`).join('') })
}

/** Deletes records beyond `limits.keep` and older than `limits.days`. */
export async function pruneRecords(ctx: RepoCtx, namespace: string, now: number) {
  const ids = (await recordRefs(ctx, namespace))
    .map((r) => r.slice(namespace.length + 1))
    .filter(isId)
    .sort((a, b) => Number(b) - Number(a))
  const oldest = now - limits.days * 86_400_000
  const drop = ids.filter((id, i) => i >= limits.keep || Math.floor(Number(id) / SEQUENCE) < oldest)
  await deleteRefs(
    ctx,
    drop.map((id) => `${namespace}/${id}`),
  )
}
export const dropRecords = async (ctx: RepoCtx, namespace: string) => deleteRefs(ctx, await recordRefs(ctx, namespace))
