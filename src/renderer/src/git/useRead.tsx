import { useEffect, useMemo, useState } from 'react'
import { IconTurnOn, IconWarn } from '@/icons'
import type { Command, Commit, Output, Refs, Result, Status } from '@shared/ipc'
import { T } from '@/lib/i18n'
import { HOLD_MS, recentCache } from '@/motion/held'
import { Skeleton } from '@/ui/Skeleton'

type ReadCommand = Extract<Command, { op: keyof Output }>

/** A status, or what is read of a repository that is not open. */
type RepoRefs = Refs & Partial<Pick<Status, 'head' | 'upstream' | 'tags'>>

/** What can change how the history looks: HEAD, refs and remotes. A rewritten status object with the same values is not a change. */
export function refsKey(status: RepoRefs) {
  // A branch's tip date changes with each new commit on it, even one without an upstream.
  return JSON.stringify([
    status.head,
    status.branch,
    status.upstream,
    status.branches.map((b) => [b.name, b.upstream, b.ahead, b.behind, b.date]),
    status.tags,
    status.remotes,
  ])
}

/** Reads of commits never change, so they are kept (most recent 80) and shown again without a request. */
const memory = recentCache<unknown>(80)
const memoryKeyOf = (id: string, command: string) => id + '\0' + command
const immutable = (c: ReadCommand) =>
  c.op === 'detail' || c.op === 'commitInfo' || ((c.op === 'diff' || c.op === 'blob') && c.side === 'commit')
/** Reads of files in the working tree or the index, which can change while the status stays as it was. */
const readsDisk = (c: ReadCommand) =>
  c.op === 'conflict' || (c.op === 'blame' && !c.hash) || ((c.op === 'diff' || c.op === 'blob') && c.side !== 'commit')
/** Reads of commits under way, so that one read ahead of its view is not started again by that view. */
const underWay = new Map<string, Promise<unknown>>()
/** Reads something about a commit into the memory; `command` is the JSON of the command. */
function readFixed(id: string, command: string): Promise<unknown> {
  const key = memoryKeyOf(id, command)
  if (memory.has(key)) return Promise.resolve(memory.get(key))
  const running = underWay.get(key)
  if (running) return running
  const read = window.nova
    .run(id, JSON.parse(command) as ReadCommand)
    .then((data) => {
      memory.set(key, data)
      return data as unknown
    })
    .finally(() => underWay.delete(key))
  underWay.set(key, read)
  return read
}
/**
 * The last answers of the reads that a whole view waits for. When such a view opens again (another repository was shown
 * in between, or a search is undone) it starts from the last answer, marked stale, while a new one is read.
 */
const recent = recentCache<{ dep: unknown; data: unknown }>(12)
/** The same for branch heartbeats: one for every unfolded repository, which would crowd the views out. */
const recentBeats = recentCache<{ dep: unknown; data: unknown }>(32)

/** The JSON of the commands the commit detail reads first; reading ahead must ask for exactly the same. */
const detailOf = (hash: string) => JSON.stringify({ op: 'detail', hash })
export const diffOf = (path: string, side: Side, hash?: string) => ({ op: 'diff' as const, path, side, hash })
/** The first diff the detail of a commit shows, when its detail is known. */
function firstDiff(id: string, hash: string) {
  const detail = memory.get(memoryKeyOf(id, detailOf(hash))) as Output['detail'] | undefined
  return detail && (detail.files.length ? JSON.stringify(diffOf(detail.files[0].path, 'commit', hash)) : '')
}
function isRead(id: string, hash: string) {
  const diff = firstDiff(id, hash)
  return diff !== undefined && (!diff || memory.has(memoryKeyOf(id, diff)))
}
/**
 * How long the commit shown may stand in for the one picked. Its detail and its diff are two reads in a row, which on a
 * busy machine take more than the usual wait; swapping then would leave the pane bare until they arrive. As long as the
 * diff pane holds its own content (WorkspaceDiff).
 */
const HOLD_DETAIL_MS = 2 * HOLD_MS
/**
 * The commit whose detail to show: `commit` once its detail and first diff are read (or HOLD_DETAIL_MS went by), until
 * then the one before it. The detail then changes in one step instead of filling up piece by piece. `late` says the wait
 * ran out, so that the loading placeholder of the new one shows at once.
 */
export function useReadyCommit(id: string, commit: Commit | undefined): { detailed: Commit | undefined; late: boolean } {
  const [shown, show] = useState(commit)
  const [waited, setWaited] = useState<string>()
  const hash = commit?.hash
  useEffect(() => {
    if (!commit) return
    let active = true
    const done = () => active && show(commit)
    const timer = setTimeout(() => {
      setWaited(commit.hash)
      done()
    }, HOLD_DETAIL_MS)
    readFixed(id, detailOf(commit.hash))
      .then(() => {
        const diff = firstDiff(id, commit.hash)
        // A pick that was passed over already needs no diff.
        return active && diff ? readFixed(id, diff) : undefined
      })
      .then(done, done)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, hash])
  // Over once both have arrived: what is read in that detail later waits its own delay again.
  const late = !!hash && waited === hash && !isRead(id, hash)
  if (!commit || !shown || shown.hash === hash) return { detailed: commit, late }
  if (!isRead(id, commit.hash)) return { detailed: shown, late: false }
  show(commit)
  return { detailed: commit, late: false }
}

/**
 * Counts the times files of the repository may have changed on disk. An edit can leave the status as it was (a file
 * that was modified stays modified), so reads of file contents go by this as well.
 */
function useDiskTick(id: string, on: boolean) {
  const [tick, bump] = useState(0)
  useEffect(() => {
    if (!on) return
    const again = () => bump((n) => n + 1)
    const off = window.nova.onChanged((changed) => changed === id && again())
    window.addEventListener('focus', again)
    return () => {
      off()
      window.removeEventListener('focus', again)
    }
  }, [id, on])
  return tick
}

/**
 * Loads a read-only Git command for the current status. A result is only shown for the
 * request that produced it, so a slow older answer never replaces a newer selection.
 * Commit reads do not depend on the status at all; history depends only on refs.
 */
export function useRead<C extends ReadCommand>(
  id: string,
  status: RepoRefs,
  command: C,
  skeleton: 'text' | 'rows' | 'code' = 'text',
) {
  const key = JSON.stringify(command)
  const fixed = immutable(command)
  // History, the overview, merge candidates, unmerged commits and a commit's tags depend only on refs and HEAD, not on
  // the rest of the status (changes, stashes...).
  const byRefs = ['history', 'mergeCandidates', 'unmergedCommits', 'markedCommits', 'tagInfo', 'insights', 'beats'].includes(command.op)
  const refs = useMemo(() => (byRefs ? refsKey(status) : ''), [byRefs, status])
  const dep: unknown = fixed ? '' : byRefs ? refs : status
  /** Reads a view starts from when it opens again; see `recent`. */
  const opens = (command.op === 'history' && !command.skip) || command.op === 'insights' || command.op === 'beats'
  const answers = command.op === 'beats' ? recentBeats : recent
  const memoryKey = memoryKeyOf(id, key)
  const [attempt, retry] = useState(0)
  const disk = readsDisk(command)
  const onDisk = useDiskTick(id, disk)
  const [result, set] = useState<{
    key: string
    dep: unknown
    attempt: number
    data?: Result<C>
    error?: string
  }>()
  useEffect(() => {
    if (fixed && memory.has(memoryKey) && attempt === 0) return
    // Effects run again when a kept view comes back; an answer for the same refs still holds.
    if (byRefs && result && !result.error && result.key === memoryKey && result.dep === dep && result.attempt === attempt) return
    let active = true
    const request = { key: memoryKey, dep, attempt }
    const read = fixed ? (readFixed(id, key) as Promise<Result<C>>) : window.nova.run(id, JSON.parse(key) as C)
    read.then(
      (data) => {
        if (opens && active) answers.set(memoryKey, { dep, data })
        if (!active) return
        // A file read again is mostly unchanged: keeping the old object spares the view working it out once more.
        set((last) => {
          const same = disk && last?.key === memoryKey && JSON.stringify(last.data) === JSON.stringify(data)
          return { ...request, data: same ? last.data : data }
        })
      },
      (error) => {
        if (active) set({ ...request, error: String(error) })
      },
    )
    return () => {
      active = false
    }
  }, [id, key, dep, attempt, onDisk])
  /** An answer from before this view asked: always right for a commit, maybe out of date for a view that opens. */
  const kept =
    attempt !== 0 ? undefined : fixed ? (memory.has(memoryKey) ? { dep, data: memory.get(memoryKey) } : undefined) : opens ? answers.get(memoryKey) : undefined
  // The old answer stays up while a newer read for the same request is under way.
  const current =
    result?.key === memoryKey && result.attempt === attempt
      ? result
      : kept && { dep: kept.dep, data: kept.data as Result<C>, error: undefined }
  const message = !current ? (
    <Skeleton kind={skeleton} lines={skeleton === 'text' ? 3 : 8} />
  ) : current.error ? (
    <div className="ws-note ws-error selectable" role="alert">
      <IconWarn aria-hidden="true" />
      <span>{current.error.replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/, '')}</span>
      <button className="secondary" onClick={() => retry((n) => n + 1)}>
        <IconTurnOn aria-hidden="true" />
        <T>重试</T>
      </button>
    </div>
  ) : null
  // `stale`: the answer shown was read before the latest status (a newer read is under way).
  // `loading`: there is no answer to this request yet, not even an older one.
  return { data: current?.data, message, failed: !!current?.error, stale: !!current && current.dep !== dep, loading: !current }
}

export type Side = 'work' | 'index' | 'commit'
