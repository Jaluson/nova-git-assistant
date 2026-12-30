import { useCallback, useEffect, useRef, useState } from 'react'
import { DECLINED } from '@shared/ask'
import type { Action, ScanResult, State, Status } from '@shared/ipc'
import { celebrate, stopEffects } from '@/motion/celebrate'
import { HOLD_MS } from '@/motion/held'
import type { Notice } from '@/ui/Toast'
import { opName } from '@/git/ops'
import { addLog, clearProgress, errorText, reportProgress } from '@/git/session'
import { watchedTabs } from '@shared/repos'
import { api } from '../bridge'
import { useFailures } from './useFailures'
import { useSummaries } from './useSummaries'

const none: never[] = []
/** What a tab says about its repository. */
type Work = { dirty: boolean; ahead: number }
type Snap = { status: Status; fetched?: number }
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
    /** The last status read of each open tab, by repository id. */
    [snaps, setSnaps] = useState<Record<string, Snap>>({}),
    /** What was read last of each repository, in full or as a summary; tabs in the background are marked from it. */
    [work, setWork] = useState<Record<string, Work>>({}),
    [error, setError] = useState(''),
    /** Label of the repository action (add, clone, switch…) in progress; these run one at a time. */
    [managing, setManaging] = useState(''),
    /** Label of the Git task running in each repository, by repository id. */
    [running, setRunning] = useState<Record<string, string>>({}),
    [loading, load] = useState(false),
    // The last read of the app's state failed; it matters while there is none yet.
    [startFailed, setStartFailed] = useState(false),
    [scanned, setScanned] = useState<ScanResult>()
  const active = state?.repos.find((r) => r.id === state.active),
    id = active?.id ?? '',
    prefs = state?.prefs,
    snap = snaps[id],
    status = snap?.status,
    busy = managing || running[id] || '',
    keepWork = (rid: string, next: Work) =>
      setWork((all) => (all[rid]?.dirty === next.dirty && all[rid].ahead === next.ahead ? all : { ...all, [rid]: next })),
    sums = useSummaries(state?.repos ?? none, state?.missing ?? none, (rid, s) => {
      // The one on screen is read in full, which may be newer.
      if (rid !== current.current) keepWork(rid, { dirty: s.changes > 0, ahead: s.ahead })
    })
  const failed = useFailures()
  const fail = useCallback((message: string, read = false) => {
    setError(message)
    if (message) failed.report(current.current, message, read)
  }, [])
  const stateRef = useRef(state)
  stateRef.current = state
  const snapsRef = useRef(snaps)
  snapsRef.current = snaps
  /** Tabs in the background that changed on disk since their status was read. */
  const stale = useRef(new Set<string>())
  const keepSnap = (rid: string, next: Snap | undefined) => {
    if (next) keepWork(rid, { dirty: !!next.status.changes.length, ahead: next.status.ahead })
    setSnaps((all) => {
      const old = all[rid]
      if (!next) {
        const rest = { ...all }
        delete rest[rid]
        return rest
      }
      // An unchanged status keeps its identity, so history paging and open menus survive a re-read. The time of the
      // last fetch is kept beside it: a fetch that brings nothing must not make open diffs read again.
      const same = !!old && (old.status === next.status || JSON.stringify(old.status) === JSON.stringify(next.status))
      if (same && old.fetched === next.fetched) return all
      return { ...all, [rid]: { status: same ? old.status : next.status, fetched: next.fetched } }
    })
  }
  const summaryIds = useRef(new Set<string>())
  summaryIds.current = new Set(Object.keys(sums.summaries))
  const serial = useRef(0),
    /** The repository action in progress (one at a time, app-wide). */
    manageLock = useRef(''),
    /** The Git command in progress per repository id; different repositories work side by side. */
    locks = useRef<Record<string, string>>({}),
    pending = useRef(false),
    current = useRef(id)
  current.current = id
  const nameOf = (rid: string) => stateRef.current?.repos.find((r) => r.id === rid)?.name ?? rid
  const problem = useCallback((e: unknown, read = false) => {
    const msg = errorText(e)
    if (msg === DECLINED) return
    fail(msg, read)
    addLog(msg, 'error')
  }, [])
  /** Set by useGitWrite: what to do when reading a status was slow. */
  const slowRef = useRef<(rid: string, ms: number, s: Status) => void>(() => {})
  /** The status read that opening a repository began; the first refresh of that repository takes it over. */
  const early = useRef<{ id: string; started: number; read: ReturnType<typeof readStatus> }>(undefined)
  /** Reads the status of a repository about to open; undefined when it fails or takes too long (refresh then deals with it). */
  const readAhead = async (rid: string) => {
    // A tab watched all along is still as it was read last; it opens at once and is read again behind that.
    const kept = snapsRef.current[rid]
    if (kept && !stale.current.has(rid) && stateRef.current && watchedTabs(stateRef.current).some((r) => r.id === rid)) return undefined
    const read = readStatus(rid)
    early.current = { id: rid, started: performance.now(), read }
    const late = new Promise<undefined>((done) => setTimeout(done, SWITCH_WAIT_MS))
    return Promise.race([read, late]).catch(() => undefined)
  }
  /** A refresh was asked for while a repository action was in progress; it is made up for when that ends. */
  const missed = useRef(false)
  /** Something outside the page opened a repository meanwhile (a notification, the tray); the list is read once this is done. */
  const reload = useRef(false)
  const refresh = useCallback(
    async (force = true) => {
      // Taken even when this refresh does not run: once a command has ended, a status read before it is out of date.
      const begun = early.current?.id === id ? early.current : undefined
      if (begun) early.current = undefined
      if (manageLock.current) missed.current = true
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
          stale.current.delete(id)
          failed.settleReads(id)
          keepSnap(id, { status: s, fetched })
        }
      } catch (e) {
        if (token === serial.current) {
          keepSnap(id, undefined)
          problem(e, true)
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
  /** Whatever status is being read now is out of date: its answer is dropped. */
  const cancelRead = useCallback(() => {
    serial.current++
    pending.current = false
    load(false)
  }, [])
  const latest = useRef(refresh)
  latest.current = refresh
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
      if (changed === current.current) return void refresh(false)
      stale.current.add(changed)
      void sums.reload([changed])
    })
    return () => {
      off()
      cancelRead()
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
  /** Tabs opened and closed while another one was opening; they follow in order, and only the last one opened counts. */
  const next = useRef<Action[]>([])
  /** The repository the tabs are on their way to; empty when they have arrived. */
  const heading = useRef('')
  // Drawn with nothing under way: the repository on screen is where they are.
  if (!manageLock.current) heading.current = ''
  async function manage(a: Action): Promise<State | undefined> {
    // Only the order of the tabs changes, so it is saved beside whatever is going on.
    if (a.op === 'moveTab') {
      try {
        const result = await api.manage(a)
        set((s) => s && { ...s, tabs: result.tabs })
        return result
      } catch (e) {
        problem(e)
        return
      }
    }
    if (manageLock.current) {
      if (a.op === 'load') reload.current = true
      if (switches(manageLock.current) && switches(a.op)) {
        if (a.op === 'visit') {
          heading.current = a.id
          next.current = next.current.filter((b) => b.op !== 'visit')
        }
        next.current.push(a)
      }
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
    /** Open once this is done; `current` only follows with the next drawing. */
    let opened: string | undefined = current.current
    if (!quiet) {
      manageLock.current = a.op
      if (a.op === 'visit') heading.current = a.id
      // Opening another repository is usually done before a busy state could be read, so that is only shown when it lasts.
      if (switches(a.op)) announce = setTimeout(() => setManaging('处理中'), HOLD_MS)
      else setManaging(a.op === 'clone' ? '克隆中' : '处理中')
      clearProgress('')
      fail('')
      if (a.op === 'load') setStartFailed(false)
    }
    try {
      // Which repository a visit opens is known beforehand, so its status is read meanwhile.
      const ahead = a.op === 'visit' && a.id !== current.current ? { id: a.id, status: readAhead(a.id) } : undefined
      const result = await api.manage(a)
      opened = result.active
      const { scan, added, ...list } = result
      // The open repository stays on screen until the status of the next one is there.
      const opens = !!stateRef.current && !!list.version && !!list.active && list.active !== current.current
      const first = opens ? await (ahead?.id === list.active ? ahead.status : readAhead(list.active)) : undefined
      // Preferences changed while this was under way are newer in the window than in this answer.
      set((s) => (s && a.op !== 'prefs' && a.op !== 'load' ? { ...list, prefs: s.prefs } : list))
      if (first) keepSnap(first.id, first)
      if (scan) setScanned(scan)
      // A repository that was made and opened; one given up at the folder dialog opens nothing. Marked once it is drawn.
      if ((a.op === 'clone' || a.op === 'init') && opens) requestAnimationFrame(() => celebrate('tab'))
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
      stopEffects()
      problem(e)
      if (a.op === 'load') setStartFailed(true)
    } finally {
      clearTimeout(announce)
      if (!quiet) {
        manageLock.current = ''
        setManaging('')
        clearProgress('')
        if (missed.current) {
          missed.current = false
          void latest.current()
        }
        const after = next.current.shift()
        if (after && !(after.op === 'visit' && after.id === opened)) void manage(after)
        // Arrived: cleared once it is drawn, as a press before that would still count from the repository before.
        else if (opened !== heading.current || opened === current.current) heading.current = ''
        // Not while another action has just begun: that one ends here too.
        if (reload.current && !manageLock.current) {
          reload.current = false
          void manage({ op: 'load' })
        }
      }
    }
  }
  // What the tabs in the background say about themselves; the open one is read in full.
  const tabIds = state?.tabs.join('\0') ?? ''
  useEffect(() => {
    const s = stateRef.current
    if (!s?.version) return
    const ids = s.tabs.filter((rid) => rid !== s.active && !summaryIds.current.has(rid))
    if (ids.length) void sums.reload(ids)
    setSnaps((all) => (Object.keys(all).every((k) => s.tabs.includes(k)) ? all : Object.fromEntries(Object.entries(all).filter(([k]) => s.tabs.includes(k)))))
  }, [tabIds, state?.version])
  useEffect(() => {
    void manage({ op: 'load' })
  }, [])
  return {
    state, set, id, prefs, status, busy, sums, work, failed,
    fetched: snap?.fetched,
    error, fail, problem, managing, running, setRunning, loading, load, startFailed, scanned, setScanned,
    refresh, manage, nameOf, current, heading, stateRef, summaryIds, cancelRead, locks, manageLock, slowRef,
  }
}
/** Actions that may put another tab on screen; done quickly one after another, all of them count. */
export const switches = (op: string) => op === 'visit' || op === 'closeTab' || op === 'closeSpace'
export type RepoSessions = ReturnType<typeof useRepoSessions>
