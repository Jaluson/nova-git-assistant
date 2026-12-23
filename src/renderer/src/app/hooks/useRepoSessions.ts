import { useCallback, useEffect, useRef, useState } from 'react'
import type { Action, ScanResult, State, Status } from '@shared/ipc'
import { HOLD_MS } from '@/motion/held'
import type { Notice } from '@/ui/Toast'
import { opName } from '@/git/ops'
import { addLog, clearProgress, errorText, reportProgress } from '@/git/session'
import { api } from '../bridge'
import { useSummaries } from './useSummaries'

const none: never[] = []
/** How long opening another repository waits for its status, so that both change on screen in one step. */
const SWITCH_WAIT_MS = 400
/** The status of a repository as the window keeps it: the time of the last fetch beside it, not in it. */
async function readStatus(id: string, cached = false) {
  const { fetched, ...status } = await api.run(id, { op: 'status', ...(cached && { cached: true }) })
  return { id, status, fetched }
}

/** The repositories of the window: the list, the open one with its status, and the actions on the list. */
export function useRepoSessions({ notify, showLog }: { notify: (n: Notice) => void; showLog: () => void }) {
  const [state, set] = useState<State>(),
    [snap, snapshot] = useState<{ id: string; status: Status; fetched?: number }>(),
    [error, fail] = useState(''),
    /** Label of the repository action (add, clone, switch…) in progress; these run one at a time. */
    [managing, setManaging] = useState(''),
    /** Label of the Git task running in each repository, by repository id. */
    [running, setRunning] = useState<Record<string, string>>({}),
    [loading, load] = useState(false),
    [scanned, setScanned] = useState<ScanResult>()
  const active = state?.repos.find((r) => r.id === state.active),
    id = active?.id ?? '',
    prefs = state?.prefs,
    status = snap?.id === id ? snap.status : undefined,
    busy = managing || running[id] || '',
    sums = useSummaries(state?.repos ?? none, state?.missing ?? none)
  const stateRef = useRef(state)
  stateRef.current = state
  const summaryIds = useRef(new Set<string>())
  summaryIds.current = new Set(Object.keys(sums.summaries))
  const serial = useRef(0),
    /** The repository action in progress (one at a time, app-wide). */
    manageLock = useRef(''),
    /** The Git command in progress per repository id; different repositories work side by side. */
    locks = useRef<Record<string, string>>({}),
    pending = useRef(false),
    current = useRef(id),
    repoList = useRef(state?.repos ?? [])
  current.current = id
  repoList.current = state?.repos ?? []
  const nameOf = (rid: string) => repoList.current.find((r) => r.id === rid)?.name ?? rid
  const problem = useCallback((e: unknown) => {
    const msg = errorText(e)
    fail(msg)
    addLog(msg, 'error')
  }, [])
  /** Set by useGitWrite: what to do when reading a status was slow. */
  const slowRef = useRef<(rid: string, ms: number, s: Status) => void>(() => {})
  /** The status read that opening a repository began; the first refresh of that repository takes it over. */
  const early = useRef<{ id: string; started: number; read: ReturnType<typeof readStatus> }>(undefined)
  /** Reads the status of a repository about to open; undefined when it fails or takes too long (refresh then deals with it). */
  const readAhead = async (rid: string) => {
    const read = readStatus(rid)
    early.current = { id: rid, started: performance.now(), read }
    const late = new Promise<undefined>((done) => setTimeout(done, SWITCH_WAIT_MS))
    return Promise.race([read, late]).catch(() => undefined)
  }
  const refresh = useCallback(
    async (force = true) => {
      // Taken even when this refresh does not run: once a command has ended, a status read before it is out of date.
      const begun = early.current?.id === id ? early.current : undefined
      if (begun) early.current = undefined
      if (!id || !state?.version || locks.current[id] || manageLock.current || (!force && pending.current)) return
      const token = ++serial.current
      pending.current = true
      if (force) load(true)
      try {
        const started = begun?.started ?? performance.now()
        // A forced read (opening, focus, F5) reads branches and tags again; the rest may use the cache.
        const { fetched, status: s } = await (begun?.read ?? readStatus(id, !force))
        slowRef.current(id, performance.now() - started, s)
        if (token === serial.current) {
          // An unchanged status keeps its identity, so history paging and open menus survive a re-read. The time of the
          // last fetch is kept beside it: a fetch that brings nothing must not make open diffs read again.
          snapshot((old) => {
            const same = old?.id === id && (old.status === s || JSON.stringify(old.status) === JSON.stringify(s))
            return same && old.fetched === fetched ? old : { id, status: same ? old.status : s, fetched }
          })
        }
      } catch (e) {
        if (token === serial.current) {
          snapshot(undefined)
          problem(e)
        }
      } finally {
        if (token === serial.current) {
          load(false)
          pending.current = false
        }
      }
    },
    [id, state?.version, problem],
  )
  useEffect(() => {
    void refresh()
    const focus = () => {
      if (!pending.current) void refresh(true)
    }
    window.addEventListener('focus', focus)
    // Changes on disk arrive through the file watcher; this slow poll is only a safety net.
    const timer = setInterval(() => {
      if (document.hasFocus()) void refresh(false)
    }, 30000)
    const off = api.onChanged((changed) => {
      if (changed === current.current) void refresh(false)
    })
    return () => {
      off()
      serial.current++
      pending.current = false
      load(false)
      clearInterval(timer)
      window.removeEventListener('focus', focus)
    }
  }, [refresh, active?.path])
  useEffect(
    () =>
      api.progress((key, line) => {
        // Lines from a repository in the background are logged under its name.
        reportProgress(line, key, key && key !== current.current ? nameOf(key) : '')
      }),
    [],
  )
  /** The repository asked for while another one was opening; it is opened next. */
  const visitNext = useRef<string>(undefined)
  async function manage(a: Action): Promise<State | undefined> {
    if (manageLock.current) {
      if (manageLock.current === 'visit' && a.op === 'visit') visitNext.current = a.id
      return
    }
    if ((a.op === 'forget' || a.op === 'locate') && locks.current[a.id]) {
      notify({
        message: '{repo} 正在{op}，请等它完成后再试',
        vars: { repo: nameOf(a.id), op: opName(locks.current[a.id]) },
      })
      return
    }
    const quiet =
      a.op === 'prefs' ||
      a.op === 'star' ||
      a.op === 'open' ||
      a.op === 'revealFile' ||
      a.op === 'openEditor' ||
      a.op === 'openTerminal' ||
      a.op === 'openLogs' ||
      a.op === 'group'
    let announce: ReturnType<typeof setTimeout> | undefined
    if (!quiet) {
      manageLock.current = a.op
      // Opening another repository is usually done before a busy state could be read, so that is only shown when it lasts.
      if (a.op === 'visit') announce = setTimeout(() => setManaging('处理中'), HOLD_MS)
      else setManaging(a.op === 'clone' ? '克隆中' : '处理中')
      clearProgress('')
      fail('')
    }
    try {
      // Which repository a visit opens is known beforehand, so its status is read meanwhile.
      const ahead = a.op === 'visit' && a.id !== current.current ? { id: a.id, status: readAhead(a.id) } : undefined
      const result = await api.manage(a)
      const { scan, added, ...next } = result
      // The open repository stays on screen until the status of the next one is there.
      const opens = !!stateRef.current && !!next.version && !!next.active && next.active !== current.current
      const first = opens ? await (ahead?.id === next.active ? ahead.status : readAhead(next.active)) : undefined
      set(next)
      if (first) snapshot(first)
      if (scan) setScanned(scan)
      if (added) {
        const bad = added.filter((x) => x.error)
        for (const x of bad) addLog('添加 {path} 失败\n{error}', 'error', { path: x.path, error: x.error ?? '' })
        notify({
          message: bad.length ? '已添加 {count} 个仓库，{bad} 个未添加' : '已添加 {count} 个仓库',
          vars: { count: added.length - bad.length, bad: bad.length },
          tone: bad.length ? 'error' : undefined,
          action: bad.length ? ['查看日志', showLog] : undefined,
        })
        void sums.reload()
      }
      if (!quiet && result.active === id && result.version === state?.version) {
        manageLock.current = ''
        void refresh()
      }
      return result
    } catch (e) {
      problem(e)
    } finally {
      clearTimeout(announce)
      if (!quiet) {
        manageLock.current = ''
        setManaging('')
        clearProgress('')
        const next = visitNext.current
        visitNext.current = undefined
        if (a.op === 'visit' && next && next !== a.id) void manage({ op: 'visit', id: next })
      }
    }
  }
  useEffect(() => {
    void manage({ op: 'load' })
  }, [])
  return {
    state, set, active, id, prefs, status, busy, sums,
    fetched: snap?.id === id ? snap.fetched : undefined,
    error, fail, problem, managing, running, setRunning, loading, load, scanned, setScanned,
    refresh, manage, nameOf, current, stateRef, summaryIds, serial, pending, locks, manageLock, slowRef,
  }
}
export type RepoSessions = ReturnType<typeof useRepoSessions>
